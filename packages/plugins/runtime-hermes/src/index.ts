import { createMeetingRunsProvider } from './meeting-run.ts';
import { registerStalledCardSweep } from './router-tasks.ts';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { definePlugin, type BotRunnersProvider, type RunnerDoor } from '@manythreads/sdk';
import { createDropDistiller } from './drop-run.ts';
import { createHermesProvider, sweepStaleProfiles } from './hermes.ts';
import { registerConnectionRoutes, resolveRunnerTarget, resolveTarget } from './connections.ts';
import { createProfilesProvider, managedEnvFrom } from './profiles.ts';
import { registerProfileChanges } from './profile-changes.ts';
import { registerActivityRoutes } from './activity-routes.ts';
import { registerDeliveryRoutes, registerWeeklyReport } from './deliveries.ts';
import { registerStopRoute } from './live.ts';
import { registerRetryRoute, registerRetryRouter } from './retry.ts';
import { registerRunViewSweep } from './run-sweep.ts';
import { registerChatRouter } from './router-chat.ts';
import { registerApprovalResume, registerRouter, registerRunJob } from './router.ts';

export { renderGatewayProfile, GATEWAY_ENV, type GatewayProfileInput, type GatewayProfileFiles } from './gateway-profile.ts';
export { runOnGateway, managedProfileName, profileFor, sessionIdFor, sseFrames, type GatewayRuntimeOptions, type GatewayTarget } from './gateway.ts';
export { runConcurrencyFrom } from './run-job.ts';
export { chatArgs, profileHome, renderConfig, renderProfile } from './profile.ts';
export { GUARDED_TOOLSETS, RUNTIME_GRANT_TOOLSETS, hermesToolsets, type HermesToolsets } from './toolsets.ts';
export { parseHermesLine, replyText, type HermesEvent } from './stream.ts';
export { childEnv, createHermesProvider, HERMES_RUNTIME_ID, sweepStaleProfiles, type HermesRuntimeOptions } from './hermes.ts';
export { CLASSIFIER_INSTRUCTION, GATE_BUDGET_MS, wrapMessage, checkList, chunksOf, classifierPrompt, hasGate, parseAnswer, runGate, type ClassifierDoor, type GateInput, type GateVerdict } from './gate.ts';
export { ARCHIVIST_PROVIDER_ID, buildDropPrompt, createDropDistiller, failureSentence, readProposalList } from './drop-run.ts';
export { RUN_QUEUE, buildPrompt, matchTrigger, mentionedHandles, registerApprovalResume, registerRouter, registerRunJob, type MessageView, type RunPayload, type RoutedTrigger } from './router.ts';

/** A profile directory older than this is a dead run's (the platform's own ceiling on a run is an hour). */
const STALE_PROFILE_MS = 2 * 60 * 60 * 1000;

/**
 * runtime-hermes: the agent runtime (SPEC §7.1, PLAN P5-10). One `bot_runtime` provider — `hermes` — that renders a Hermes
 * profile from a `BOT.md` (its body is `SOUL.md`), starts one Hermes process per run in that profile and stops it, plus the
 * router that decides which `conversation`, `mention` and `channel_message` triggers a posted message fires and the job
 * that runs one. `runtime-rules` registers the other provider, so a `rules` bot runs with no model at all; both are looked
 * up by the value in `bots.runtime` (`ctx.providers.get('bot_runtime', runtime)`).
 *
 * The run's authority is the run's own MCP endpoint (`ctx.runs`): the profile is pointed at it, and nothing else — no
 * provider key, no repo credential, no memory address — is written into a profile. That invariant is the phase's exit gate.
 */
export default definePlugin({
  manifest: {
    name: 'runtime-hermes',
    version: '0.1.0',
    kind: 'server',
    // The run/tool door (mint a run per invocation, post the reply as the run's bot), the message subscription that routes
    // triggers, the job a run executes in, and the provider itself.
    extends: ['event.subscribe', 'event.emit', 'job.register', 'provider.bot_runtime', 'provider.hermes.profiles', 'provider.inbox.distiller', 'provider.meeting.runs', 'tool.invoke', 'hook.pre_egress'],
    migrations: 'migrations',
    // `runtime.gate.held`: the gate stopped a run before any model call (P5-11). `hook.pre_egress` is used to redact the message an approver is shown.
    events: {
      emits: [
        'runtime.gate.held',
        'runtime.task.not_woken',
        'runtime.scheduled_job.started',
        'runtime.scheduled_job.finished',
        'hermes.connection.created',
        'hermes.connection.updated',
        'hermes.connection.deleted',
        'hermes.connection.tested',
        'hermes.profiles.changed',
        'bot_runner.run.refused',
        'bot_runner.run.retried',
        'bot_runner.run.unmetered',
        // the webhook trigger tells a lead once a minute when a bot cannot post in the endpoint's channel or is over its hourly cap (the webhooks plugin owns the type and the other reasons)
        'webhooks.provider_event.refused',
      ],
      consumes: ['bot_runner.run.retried', 'channel.message.posted', 'channel.message.transcribed', 'approvals.approval.decided', 'tasks.task.handed_off', 'tasks.task.completed', 'scheduled_jobs.scheduled_job.ran', 'connections.inbox.claimed', 'bots.bot.loaded', 'bots.bot.removed', 'llm.key.changed', 'conversations.turn.regenerated', 'webhooks.provider_event.received', 'bots.run.closed', 'project.issue.opened', 'channel.incident.changed', 'channel.standup.digested'],
    },
    // `bots` owns the rows this routes (and compiles what it needs into them); `channels` owns the messages it reacts to.
    // `guardrails-dlp` redacts the message an approver is shown when the gate holds one (a preview that cannot be redacted is not shown).
    dependsOn: ['bots', 'channels', 'teams', 'guardrails-dlp', 'projects'],
  },
  register(ctx) {
    const dataRoot = (process.env['MANYTHREADS_RUNTIME_DIR'] ?? join(tmpdir(), 'manythreads-runtime')).trim();
    // A server that died mid-run left its profiles (run token, bot key) on disk: anything older than the longest run goes.
    void sweepStaleProfiles(dataRoot, STALE_PROFILE_MS).catch(() => undefined);
    ctx.providers.register('meeting.runs', createMeetingRunsProvider(ctx, { info: (line) => void process.stderr.write(`${line}\n`), warn: (line) => void process.stderr.write(`${line}\n`) }));
    ctx.providers.register(
      'bot_runtime',
      createHermesProvider({
        bin: (process.env['MANYTHREADS_HERMES_BIN'] ?? 'hermes').trim() || 'hermes',
        prefix: (process.env['MANYTHREADS_HERMES_PREFIX'] ?? '')
          .split(' ')
          .map((part) => part.trim())
          .filter((part) => part !== ''),
        dataRoot,
        // The whole environment is offered; the provider passes on only its allowlist (`childEnv`).
        env: process.env,
        killGraceSeconds: Number(process.env['MANYTHREADS_HERMES_KILL_GRACE'] ?? '15') || 15,
        // Looked up per run: the runners plugin may load after this one.
        runners: () => ctx.providers.get<RunnerDoor>('runner'),
        // The Hermes gateways of the team's connections (`placement.gateway`), looked up per run.
        gateways: {
          resolve: (query) => resolveTarget(ctx, query),
          // `placement.runs_on` and the workspace default runner (P19-03): the runner catalog decides, never a team connection of the same name.
          resolveRunner: (query) => resolveRunnerTarget(ctx, query),
          defaultRunner: async (teamId) => (await ctx.providers.get<BotRunnersProvider>('bot.runners')?.teamRunners({ teamId }))?.defaultRunner ?? null,
        },
      }),
    );
    const profiles = createProfilesProvider(
      ctx,
      { info: (line) => void process.stderr.write(`${line}\n`), warn: (line) => void process.stderr.write(`${line}\n`) },
      managedEnvFrom(process.env),
    );
    ctx.providers.register('hermes.profiles', profiles);
    // The Archivist's drop run (P8-18): memory-inbox asks for it when it needs a dropped item turned into concepts, and files only a Reference when this is absent.
    ctx.providers.register('inbox.distiller', createDropDistiller(ctx, { info: (line) => void process.stderr.write(`${line}\n`), warn: (line) => void process.stderr.write(`${line}\n`) }));
    registerProfileChanges(ctx, profiles.notify);
    registerConnectionRoutes(ctx, {}, profiles.notify);
    registerRouter(ctx);
    // the stalled-card sweep is a timed job, registered with the plugin and not inside the router (whose only work is to subscribe)
    registerStalledCardSweep(ctx);
    registerChatRouter(ctx);
    registerRetryRouter(ctx);
    registerStopRoute(ctx);
    registerRetryRoute(ctx);
    registerActivityRoutes(ctx);
    registerDeliveryRoutes(ctx);
    registerWeeklyReport(ctx);
    registerRunViewSweep(ctx);
    registerApprovalResume(ctx);
    registerRunJob(ctx);
  },
});
