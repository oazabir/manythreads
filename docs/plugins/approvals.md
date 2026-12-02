# approvals

The Approvals inbox and the one handler behind it (SPEC §7.3, PLAN P5-20). Two things pause for a person and nothing else
does: a **gate** (before any model call; P5-11) and an **approval** — a call waiting for a person. This plugin owns the second.
`needsApproval` is one mechanism with four ways of being set; every way ends in the same row, the same inbox and the same
decision.

## The four sources (and a fifth, `agent`, below)

| `source` | Set by | Wired |
|---|---|---|
| `grant` | the per-grant flag: `approvals.needsApproval` in `BOT.md`, compiled into `capability_grants.needs_approval` | P5-20: the MCP gateway and the Hermes runtime's own scope |
| `dlp` | the DLP `require_approval` outcome (SPEC §15) — a bot whose Guard rules carry `dlp:require_approval` — **and the gate** (SPEC §7.3, P5-11; tool `llm.gate`): a guard decided that a model call waits for a person, which is what "held by the guard" means on the card | P5-20: the model call is held in `runtime-hermes`; P5-11: the gate files its hold here too |
| `environment` | an Environment with `protected: true` on every tool tagged with it | phase 6 — the handler already takes it |
| `dispatch` | `dispatch: strict` in `TEAM.md`, on `tasks.handoff` | phase 6 — the handler already takes it |

**Why the gate is `dlp` and not a fifth source.** SPEC §7.3 names four sources and the table's `CHECK` (and every client's label) is those four. The gate is the bot's own Guard
section deciding, before a model call, that it waits for a person — the same family as the DLP hold, with the same hand-back (`resume.kind = 'handoff'`), the same card ("held by the
guard") and the same approvers. It is told apart by its tool, `llm.gate` against `llm.call`, and by `args_preview.stage`. If a later phase needs the sources to be filtered by
mechanism, a fifth value is a migration of one `CHECK` and one enum map; nothing here depends on there being four.

`approvalSourceFor({ environmentProtected, dispatchStrict, dlpRequiresApproval, grantNeedsApproval })` (`@manythreads/shared`)
is the question every caller asks; a call that is several things at once is **one** approval, named by the first source in that
order. Phase 6 only has to pass what it knows; it adds no table, route or screen.

## A fifth source: `agent` — a bot asks a person (P24)

Not one of the four ways a call is flagged: here the **bot** stops and asks. Two things file one, both with `source: 'agent'` and `resume.kind = 'handoff'` (migration 0005 widens the `CHECK`):

| `tool` | Filed by | What a decision does |
|---|---|---|
| `approvals.ask` | the bot itself, with the tool of the same name | the bot is woken in the same thread with the answer (runtime-hermes `wakeAfterAsk`) |
| `agent.command` | runtime-hermes, when a Hermes run stops at a command its program thinks is risky (`approval.request` in the run's events) | the answer (`once` or `deny`, and the note) is passed to the waiting program, which goes on |

**Lists carry a lean ask (P29 review):** an ask's or a command's `details` and `command` are clipped to 300 characters in every list response (`argsTruncated` is set when they were); the whole stored text is read from `GET .../approvals/:id/args`, by anyone who can read the approval. A row in a list shows Open, never one-click Approve, for an ask with details or a command.

**`approvals.ask` is a tool every bot has**, on every runtime, with no line in its `BOT.md`: the plugin declares it with `default: true` (`CapabilityDeclaration`), and the broker offers a `default` capability to every bot with no allowlist entry. A bot's own entry still decides first (`needsApproval` on it works as for any tool). Input: `question` (one sentence, ≤300) and `details` (what the person needs to read, ≤3000). It answers at once; the bot ends its turn. Asking again for the same question while it is pending is the same approval. The card reads as a question (the bot's name and question, Yes / No), in the thread and in the team's Approvals list, with a note box that goes back to the bot. Every bot's instructions say to use it (`output-style.ts`).

**The person the bot is working for may answer it** (migration 0006: for `agent` only, `approvals_block_reasons` does not refuse the requester, a guest excepted), next to the named approvers or the team's leads. For every other source the requester still never decides their own request. For the same reason a run in a private conversation is not refused when only that person could decide an `agent` question. `ApprovalProvider.answerOf` reads the answer (status, note, who decided) for the plugin that waits.

## The handler: `ctx.providers.get<ApprovalProvider>('approvals')`

Extension point `provider.approvals`, types in `@manythreads/sdk` (`src/approvals.ts`). Look it up when a request arrives, not in
`register`. Without the plugin every caller **fails closed** exactly as before P5-20 (the call is refused with `approval_required`);
running a call the grant says a person must approve is the one thing the flag exists to stop.

```ts
const { approvalId, created } = await ctx.runs.asBot(run, (tx) =>
  approvals.request(tx, {
    runId: run.runId,
    source: 'grant',
    tool: 'email.send',
    summary: approvalSummary('email.send', args),         // one line for the inbox
    argsPreview: previewArgs(args),                        // clipped; keys named token/password/key/... are '[hidden]'
    resume: { kind: 'tool', capability: 'email.send', args, trigger: 'mention' },
    dedupeKey,                                             // asking twice for the same pending thing is one approval
  }));
```

* **A run is what an approval hangs from.** The bot, the team, the workspace, the person who asked (the **requester**; the bot itself when
  nobody did) and the thread the run answers in come from the run row (`bot_runs`, bots 0009 adds `channel_id` and `reply_root_id`;
  `ctx.runs.open` takes them). The caller cannot name another bot's run: `app.approvals_request` accepts the system role or the run's own bot in the
  run's own transaction (`app.actor()` is the bot's actor and `app.run_id()` is this run), and refuses anyone else with 42501.
* **One approval per asker.** The dedupe key is scoped by bot *and requester* (`approvals_dedupe (bot_id, requester_id, dedupe_key)`): a second person asking
  for the identical call gets a request of their own and is never folded into the first — otherwise they would be handed a row whose requester is someone
  else and could approve it. The door loops (bounded) if the row it conflicted with was decided meanwhile, so it never answers a missing id.
* `requestToolApproval(ctx, run, tool, input, { approvers? })` (`@manythreads/sdk`) is the `grant` source's one call, used by `gateway-mcp` and `runtime-hermes`: preview, summary, resume and the
  one stable `approvalDedupeKey` are built in one place. It answers null without the plugin (callers fail closed).
* **Reads never wait.** A read runs as the asking person; an approved re-run would run it as the bot. `gateway-mcp` refuses a read tool flagged `needsApproval` (`forbidden`, with the reason).
  The Hermes scope already runs every call as the bot.
* **A long call.** The preview is clipped (20 keys, 10 items, 3 levels, 300 characters) and `args_truncated` says so; the card then says the preview is cut short and the Approve button stays
  disabled until the approver has opened the full call (`GET …/args`).
* The row's `tool` equals `resume.capability` for a tool call (a CHECK), so the inbox cannot show one thing and run another.
* **A tool that may never wait is refused at every door** (`NEVER_APPROVAL_GATED` in the SDK, today `memory.retain`: an approved call re-runs in a new run with none of the first run's source log, so a rule that reads that history would be decided blind). `requestToolApproval` answers `{ refused }`; **`request` itself throws `NeverApprovalGatedError`** for the tool it names *or* the capability its resume would re-run, before anything is written (whatever the source); the resume job refuses one that exists; and migration `0002_never_gated.sql` adds `CHECK (tool NOT IN ('memory.retain')) NOT VALID` to `approvals`, so a plugin that calls `app.approvals_request` directly gets 23514. A test keeps the constraint's list equal to the SDK's.
* `request` writes the row, emits `approvals.approval.requested` and pushes `approval.changed` to the team's people.
* **A refusal the caller survives.** In a private conversation nobody but the requester could decide (a private channel, a DM, a bot
  conversation with nobody else in it) the door refuses with AP001 and `request` throws `NoEligibleApproverError` — and, since a refused
  statement aborts the caller's transaction, it first rolls back to a savepoint, so the caller can still answer (the runtime's notice,
  the stopped run) instead of failing every later statement with `current transaction is aborted`.
* **The re-run waits for the run that asked.** `ctx.runs.inheritSources` accepts only a source run that has ended (its log takes no further lines from new calls) and a target that is live. A run that asked for an approval ends `stopped` as soon as it notices; if a person approves before that, `approvals.execute` ends the run itself — **never failing the call because the run was open**: a run no worker holds (an external client's MCP run: minted with a pairing token, no channel, no thread, no router job, so nothing else will ever close it) is ended at once (`stopped`; its tokens are revoked and every door of the run service refuses it, so its log is final); a run a router worker holds is left to finish: the call is put off (ten seconds at a time for the first two minutes, then a minute, a second job of the queue, not a retry) until the run's **own deadline** — the expiry of its token, which is its budget (`limits.timeoutSeconds` plus slack, 15 minutes when nothing says) — and is ended all the same only 30 seconds after that. A model that keeps working after the person approved therefore still posts its reply; the call is made once the run has ended. The stuck-row sweep leaves an approved call alone while its origin run is still going. Only then is the whole log inherited and the call made. Migration 0003 adds `had_run` (set by a trigger on insert): an approval whose `run_id` was set and is now NULL (its run was deleted) fails closed — the call is not made, with the reason on the card.
* **The re-run starts having read what the stopped run had read.** `approvals.execute` gives the new run the stopped run's `run_source_log` (`ctx.runs.inheritSources`: one set-based `INSERT … SELECT DISTINCT`, no limit — a truncated copy would let a person line past the cut read as a clean run; it refuses a run that is not the same bot's, and the call is not made if the copy fails) before the call is made, so the memory rule (SPEC §12.1: no wider than the narrowest source a run read) still sees the person or private source behind a page or message the approved call writes. `approvalSummary` is taken from `previewArgs` (clipped, secret-named keys hidden), the same value the approver sees.
* `pendingForRun(tx, runId)`: how many approvals a run is waiting on. `runtime-hermes` ends a run that has any as `stopped`, not `done`.
* `claim(tx, approvalId, { botId, source })`: for a `handoff` (below); system transaction only; answers the payload **once**.

## What approving does

The run that asked has already ended: a model cannot wait for a person and its process is gone. So approving does not "resume the
conversation". It does the one thing that was approved, once, and records what became of it (`outcome`):

* **`resume.kind = 'tool'`** — `grant` approvals (and, in phase 6, `environment` / `dispatch`). The decide route queues the
  `approvals.resume` job in the decision's own transaction. That job only *claims* the row (`queued` → `running`, committed together with the
  `approvals.execute` job it queues — see "Once" below); `approvals.execute` opens a fresh run for the bot (same trigger, same asker while they are still on the team), asks the broker again
  (a grant removed since, or a path the guard now refuses, ends the approval `failed` with the reason), and calls the stored capability as
  the bot inside `ctx.runs.asApproved(run, capability, …)`. `asApproved` waives `needsApproval` for **exactly that capability in that
  transaction** and nothing else (`Actor.approvedCapability`, an in-memory property of the transaction's actor — not a setting SQL can
  change). `asApproved` is behind its own manifest extension, `approval.resume`, which only this plugin declares: another plugin that holds
  `tool.invoke` is refused (`kernel/test/plugins/identity-gate.test.ts`). The job never throws.
* **`resume.kind = 'handoff'`** — `dlp` approvals. Only the runtime that stopped the model call knows how to restart it, so approving
  emits `approvals.approval.decided`, and `runtime-hermes` (a consumer of that event) calls `claim`, gets its own stored payload back
  and puts the run on its queue again with the approval's id. The pre-call check then lets that **one** finding through as written
  (`dlpMode: 'approved'`) — never past a preset that refuses outright (`customer-facing`), and the egress and budget checks still apply.
* **Deny** settles it and nothing runs.

The stored call's real arguments live in `resume`, the one column `manythreads_app` is not granted; the inbox shows `args_preview`.

### Once

The call may be an email or a deploy, so "at most once" is kept by three things together, not by a transaction (a transaction rolls back
after a side effect committed elsewhere, and a retry would repeat it):

1. **Two jobs.** `approvals.resume` claims (`queued` → `running`, `started_at`) and queues `approvals.execute` in the same committed
   transaction, so the claim is durable *before* anything happens and a crash after it leaves a visible `running` row.
2. **No retry.** Both queues are `maxAttempts: 1` (a failed job is dead), and `approvals.execute` refuses to start when it is not the first
   attempt — the kernel's reaper puts a job whose worker died back on its queue whatever the queue's own limit says. The refusal settles the
   row `failed` ("interrupted; it may or may not have been made"); it never re-runs.
3. **A sweep.** `approvals.sweep` (every five minutes) turns an approved call still `queued` or `running` after `APPROVAL_RUN_TIMEOUT_MINUTES`
   (15) into `failed` with a sentence that says what is and is not known, and lets a pending approval lapse at `expires_at`
   (`APPROVAL_TTL_DAYS`, 7) as `expired`. A lapsed-but-unswept approval is already undecidable (`not_pending`). The card stops polling after the
   timeout and says the result never came back.

## Who can see it

An approval's summary, preview (including the redacted excerpt of a DLP hold), requester and channel are made of the conversation it came
from, so the policy is `team readable` **and** (`channel_id IS NULL` or the caller can read that channel — `app.visible_channel_ids`, hoisted
like the team set). An approval raised in a private channel, a DM or a bot conversation is visible to that conversation's people and nobody else
on the team, and an approver who cannot read the channel **cannot decide** (the decide rule answers `not_found`, exactly as for another team's
id). `GET /api/threads/:rootId/approvals` is the same query under that policy, so a thread the caller cannot read answers nothing.

## Who can decide

`approver_scope` is resolved when the approval is filed, from the bot's `approvals.approvers` (BOT.md; `bots.approvers`, written by the
loader) or the list the caller passes:

* `role:<tag>` — a holder of that role tag (`app.roles` / `app.role_members`, the `role:on-call` of `TEAM.md`);
* `person:<id>` — that person;
* **nothing named → the team's leads and the workspace owners and admins.**

When a tag or a person is named, the scope is exactly that: a lead who does not hold the tag does not decide. **The requester never
decides their own request**, whatever else they are (including a lead, an admin, or a holder of the named tag): `app.approvals_decide` refuses
them with 42501 and the inbox shows a sentence instead of the buttons. A guest never decides. The decider must also be able to *see* the
approval, which means being on the team (or a workspace admin).

`app.approvals_block_reasons(ids[])` answers, per approval and computed set-wise (the caller's person, tags, led teams and visibility sets are read once,
not once per row), NULL when the caller may decide, else `requester | not_approver | not_pending | not_found`; `approvals_block_reason(id)` is the same for one.
The lists call the set function once, so the screen and the rule cannot differ, and the decide door runs the same function before it writes.

## Tables (migration 0001; PLAN A.5; 0002 adds the never-gated CHECK)

`approvals` (`source`, `status` `pending|approved|denied|expired`, `outcome` `none|queued|running|ran|failed`, `tool`, `summary`, `args_preview`, `resume`,
`resume_kind`, `approver_scope`, `requester_id`, `requester_name`, `bot_id`, `run_id`, `channel_id`, `thread_root_id`, `args_truncated`, `expires_at`, `dedupe_key`) and
`approval_decisions` (one per approval, UNIQUE). Both: RLS enabled and forced, `team_id = ANY (readable_team_ids('read'))` for reads (hoisted),
**no write policy for the request role** (it reads every column but `resume` and `dedupe_key`) — the system role writes, and the two definer doors below. Names are stored on the row (actors are
readable only by themselves, so a list cannot join them).

* `app.approvals_request(run, source, tool, summary, args_preview, resume, approvers, dedupe_key)` — the filing door (above).
* `app.approvals_full_args(id)` — the stored arguments of a tool call, for the people who may decide it only (42501 otherwise).
* `app.approvals_decide(id, decision, note)` — checks, flips `pending` once (a second decider gets 55000, mapped to 409) and writes the
  decision; approving sets `outcome = 'queued'`.

## Routes

| | |
|---|---|
| `GET /api/teams/:slug/approvals?status=pending\|decided&limit=` | the inbox: items (each with `canDecide` / `blockReason`) and `waiting` |
| `GET /api/teams/:slug/approvals/summary` | `{ waiting, mine, overdue, mineOverdue }` — the sidebar badge shows `mine` (what the caller may decide) and turns amber while `mineOverdue` is above zero; `overdue` counts every pending one in the team older than `APPROVAL_OVERDUE_HOURS` (24) |
| `POST /api/teams/:slug/approvals/:id/approve` and `/deny` | body `{ note? }` → `{ approval }`; 403 for the requester or a non-approver, 409 once decided |
| `GET /api/teams/:slug/approvals/:id/args` | the whole stored call (secret-named keys still `[hidden]`), for the people who may decide it; 403 for anyone else |
| `GET /api/threads/:rootId/approvals` | the approvals raised in that thread, for the card under its replies |

Live push `approval.changed` `{ teamId, approvalId }` to the team's people when one is raised, settled or finished (a hint to refetch; the lists are
the truth, and the client also polls every two seconds while a card says `queued`).

## Events (registry, version 1)

`approvals.approval.requested`, `approvals.approval.decided`, `approvals.approval.resumed` (`outcome` `ran|failed`). Ids and the tool name
only — never the arguments.

## Web

The sidebar's Approvals entry (order 35) shows the team's pending count and opens the inbox (`/t/:team/approvals`): Waiting (oldest first) and
Decided on the left, the selected card on the right. The same card sits under a thread's replies (`thread-approvals`). Classes are prefixed
`apr-`; the layout reuses the Threads inbox's shared classes.

A waiting row shows the asker's picture, the request as one sentence ("Nadia asked Support responder to send an email to m.okafor", built in
`sentence.ts` from the clipped preview), a coloured risk tag chosen by *why* it waits (`risk.ts`: protected environment is red "Production", a guard hold
is amber "Sensitive data", a strict hand-off is grey, a flagged tool is amber "Needs approval") and an age pill. The pill is plain until the request is
`APPROVAL_OVERDUE_HOURS` (24) old, then amber with the words ("Waiting 2 days"); the sidebar badge turns amber with it. Whoever may decide gets Approve
and Deny on the row (on hover or keyboard focus; always on touch) and in the header of the detail; a request whose preview was cut short offers Open on the
row instead, because nobody approves a call they have not read.

**What a row and a card say (P42-04).** Under the sentence a row has a second line (`approvalDetail` in `sentence.ts`): the first line of a command (`agent.command`) in a code font, or of a question's details, then the team channel it was asked in (`#dev`; `channelName` on the approval, null for a direct message, a conversation or a channel the caller cannot read). Two commands asked in one channel can be told apart without opening either. Every capability a plugin declares has a sentence in `PHRASES` ("open the pull request “Fix the build”"); a tool the table does not know reads "use the crm merge tool", never the dotted name. A person who cannot decide a waiting question is told who can: the server gives up to four names (`waitingFor`, alphabetical) and how many in all (`waitingForTotal`), from `app.approvals_waiting_for` (migration 0011, a definer over `app.approvals_deciders` that answers only for approvals the caller may read, and only for pending ones), and the card says "Waiting for Nadia and Omar (on-call)." Without names it falls back to the roles as words ("on-call", never `role:on-call`) and the team's leads. The tool's own name and the server's one-line summary (`pages.write · pages/x.md`) are under **Details** on the card.

**Answering in the channel and in the dock (P29).** A pending question of an agent run is also drawn as a strip under the thread root in the channel and above the composer of an open thread (`clients/web/src/taskview/QuestionStrip.tsx`): the same Yes and No, the same "view the full call before Yes when the preview is cut short" rule and the same decide route as the card (the strip and the card share `useDecision`). Two routes and one push feed it: `GET /api/channels/:channelId/approvals/pending` (up to 50, oldest first, for people who may decide; none for a guest), `GET /api/threads/:rootId/approvals` (one read gives the thread's list and, on a 409 from a decision, who already answered: "Already answered by Omar"), and `approval.changed`, which now carries `channelId` and `threadRootId` when the question was asked in a thread, so a page showing another channel does not read again. The list stays the truth; the push is a hint.

## Not here

* The **gate** (P5-11) — a gate-list topic stops a run before any model call and creates a pending approval through this handler; not built.
* Environment `protected` and `dispatch: strict` (phase 6) — typed, not wired.
* The conversation is not resumed: an approved tool call runs once and the card says so; the person can ask the bot again.
* A bot loaded before bots 0009 carries no `approvers` until its `BOT.md` next changes; the Hermes runtime passes the definition's own list, the MCP
  gateway reads the column, so such a bot's MCP approvals default to the team's leads.
* Escalation of a pending approval (`handover.escalation`) is not implemented; a pending one lapses after seven days (a column default, not yet a setting).
