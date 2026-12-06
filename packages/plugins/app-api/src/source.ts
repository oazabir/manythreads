import { conflict, forbidden, invalid, notFound, type ApiDoor, type BotRunHandle, type PluginTx, type ToolApprovalCard, type ToolSource } from '@manythreads/sdk';
import { z } from 'zod';
import { OPERATIONS, operationNamed } from './ops/index.ts';
import { approvalOf, clipLists, type Operation } from './operation.ts';

// The operations as a source of tools (PLAN P46-02). The gateway asks `offered` which a bot may list and hands `call` the one it invoked AFTER the capability broker
// allowed it (the bot's BOT.md grants the name; `needsApproval` there adds a card on top). This source adds three rules of its own, and they are the point:
//
//   1. a run nobody asked is offered nothing: the person who asked is the authority, and a schedule, a webhook or a live call has none;
//   2. the call is made AS that person, through the server's own route (the door), so what the person may not do, the bot may not do;
//   3. an operation marked `approval: 'always'` waits for a person whatever the bot's grant says.

/** Only a run a person started by asking the bot (a conversation, or a mention in a channel). Mirrors the rule for `person:*` connections. */
const ASKED: ReadonlySet<string> = new Set(['conversation', 'mention']);

const NOBODY_ASKED = 'This tool acts with the rights of the person who asked you, and nobody asked in this run.';

/**
 * The run id of the listing handle the gateway judges a bot by when no run is open (gateway-mcp `listingHandleOf`): a client such as a Hermes profile lists tools ONCE per bot, at
 * connect, with no asker, so a list that hid the operations from it would hide them for good. Only the listing is wider; a CALL still needs a run a person started (`hasAsker`).
 */
const LISTING_RUN_ID = '00000000-0000-0000-0000-000000000000';
const isListing = (run: BotRunHandle): boolean => run.runId === LISTING_RUN_ID && run.askerActorId === null && ASKED.has(run.trigger);

const hasAsker = (run: BotRunHandle): run is BotRunHandle & { askerActorId: string } => run.askerActorId !== null && ASKED.has(run.trigger);

/** The sentence a route's own refusal carries (`{ error: { code, message } }`), or a plain one when the body is not in that shape. */
function sentenceOf(body: unknown, fallback: string): string {
  const message = (body as { error?: { message?: unknown } } | null)?.error?.message;
  return typeof message === 'string' && message !== '' ? message.slice(0, 500) : fallback;
}

/** What the arguments got wrong, in the words a model can correct. */
const problemsOf = (error: z.ZodError): string =>
  error.issues
    .slice(0, 5)
    .map((i) => `${i.path.length > 0 ? `${i.path.join('.')}: ` : ''}${i.message}`)
    .join('; ');

/** The slug of the team a run belongs to; null when the bot has none (the workspace Brain), which is then asked to say which team. */
async function teamSlugOf(tx: PluginTx, run: BotRunHandle): Promise<string | null> {
  const row = await tx.query<{ slug: string }>('SELECT slug FROM app.teams WHERE id = $1::uuid', [run.teamId]);
  return row.rows[0]?.slug ?? null;
}

/** Fills `team` from the run's own team when the operation takes one and the call left it out. */
async function withTeam(op: Operation, tx: PluginTx, run: BotRunHandle, input: Record<string, unknown>): Promise<Record<string, unknown>> {
  if (!op.needsTeam || (typeof input['team'] === 'string' && input['team'] !== '')) return input;
  const slug = await teamSlugOf(tx, run);
  if (!slug) throw invalid('team: say which team, with its slug');
  return { ...input, team: slug };
}

/** Where the copies go. Writing here by hand is refused by the file operations, so a copy stays as it was saved. */
export const BACKUP_FOLDER = 'backups';

/** The time as a folder name: sortable and without the characters a path dislikes. */
export const stampOf = (at: Date): string => at.toISOString().replace(/[:.]/g, '-');

/**
 * Saves a copy of each file into `backups/<time>/<path>` of the team, as the asker, in one commit. Returns where the copies are. A file that does not exist has nothing to keep;
 * anything else that goes wrong stops the call, because the copy was the condition for changing the file.
 */
async function saveCopies(api: ApiDoor, run: BotRunHandle & { askerActorId: string }, team: string, paths: readonly string[]): Promise<string[]> {
  const door = (method: 'GET' | 'POST', route: string, extra: { params?: Record<string, string>; query?: Record<string, string>; body?: unknown }) =>
    api.call({ actorId: run.askerActorId, workspaceId: run.workspaceId, runId: run.runId, method, route, ...extra });
  const stamp = stampOf(new Date());
  const changes: Array<{ op: 'put'; path: string; content: string; encoding: string }> = [];
  for (const path of [...new Set(paths)]) {
    const read = await door('GET', '/api/teams/:slug/repo/blob', { params: { slug: team }, query: { path } });
    if (read.status === 404) continue;
    if (read.status < 200 || read.status >= 300) throw conflict(`A copy of ${path} could not be made first (${sentenceOf(read.body, 'the app refused it')}), so nothing was changed.`);
    const blob = read.body as { content?: string; encoding?: string };
    changes.push({ op: 'put', path: `${BACKUP_FOLDER}/${stamp}/${path}`, content: blob.content ?? '', encoding: blob.encoding ?? 'utf8' });
  }
  if (changes.length === 0) return [];
  const saved = await door('POST', '/api/teams/:slug/repo/commit', { params: { slug: team }, body: { changes, message: `Copy before a change made through a bot (${changes.length} file${changes.length === 1 ? '' : 's'})` } });
  if (saved.status < 200 || saved.status >= 300) throw conflict(`The copy before the change could not be saved (${sentenceOf(saved.body, 'the app refused it')}), so nothing was changed.`);
  return changes.map((c) => c.path);
}

export function createAppApiSource(api: ApiDoor): ToolSource {
  const tools = OPERATIONS.map((op) => ({
    name: op.name,
    description: op.description,
    inputSchema: z.toJSONSchema(op.input, { target: 'draft-7', io: 'input' }) as Record<string, unknown>,
    kind: op.kind,
  }));

  const parse = (op: Operation, input: Record<string, unknown>): { ok: true; value: unknown } | { ok: false; problem: string } => {
    const checked = op.input.safeParse(input);
    return checked.success ? { ok: true, value: checked.data } : { ok: false, problem: problemsOf(checked.error) };
  };

  return {
    id: 'app-api',
    tools,

    async offered(_tx: PluginTx, run: BotRunHandle): Promise<readonly string[]> {
      return hasAsker(run) || isListing(run) ? OPERATIONS.map((o) => o.name) : [];
    },

    async call(tx: PluginTx, run: BotRunHandle, tool: string, given: Record<string, unknown>): Promise<unknown> {
      const op = operationNamed(tool);
      if (!op) throw notFound(`Nothing implements “${tool}”.`);
      if (!hasAsker(run)) throw forbidden(NOBODY_ASKED);
      const input = await withTeam(op, tx, run, given);
      const parsed = parse(op, input);
      if (!parsed.ok) throw invalid(parsed.problem);
      const request = op.request(parsed.value as never);
      const wanted = op.backup ? op.backup(parsed.value as never) : [];
      const copies = wanted.length > 0 ? await saveCopies(api, run, (parsed.value as { team: string }).team, wanted) : [];
      const res = await api.call({
        actorId: run.askerActorId,
        workspaceId: run.workspaceId,
        runId: run.runId,
        method: op.method,
        route: op.route,
        ...(request.params ? { params: request.params } : {}),
        ...(request.query ? { query: request.query } : {}),
        ...(request.body !== undefined ? { body: request.body } : {}),
      });
      if (res.status >= 200 && res.status < 300) return { ok: true, ...(asRecord(clipLists(op.answer ? op.answer(res.body) : res.body))), ...(copies.length > 0 ? { copiedTo: copies } : {}) };
      const why = sentenceOf(res.body, 'The app refused it.');
      if (res.status === 400) throw invalid(why);
      if (res.status === 401 || res.status === 403) throw forbidden(why);
      if (res.status === 404) throw notFound(why);
      if (res.status === 409) throw conflict(why);
      if (res.status === 429) throw conflict('Too many of these in a short time. Wait a minute and try again.');
      // anything else is the app's fault, not the model's: the gateway logs this and answers "the call failed"
      throw new Error(`the app answered ${res.status} to ${op.method} ${op.route}`);
    },

    async approval(tx: PluginTx, run: BotRunHandle, tool: string, given: Record<string, unknown>): Promise<ToolApprovalCard | null> {
      const op = operationNamed(tool);
      if (!op || !hasAsker(run)) return null;
      const parsed = parse(op, await withTeam(op, tx, run, given).catch(() => given));
      // a call that would be refused as malformed files no card: the call itself says what is wrong
      if (!parsed.ok) return null;
      if (approvalOf(op, parsed.value as never) !== 'always') return null;
      return op.card ? op.card(parsed.value as never) : { summary: `${op.name}`, preview: parsed.value as Record<string, unknown> };
    },
  };
}

const asRecord = (v: unknown): Record<string, unknown> => (v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : { result: v });
