import {
  ActorId,
  BOT_BOARD_NAME,
  CreateTaskRequest,
  TASK_TRANSITIONS,
  TaskKind,
  type Board,
  type BoardColumn,
  type BoardId,
  type BotSummary,
  type RosterMember,
  type Task,
  type TaskEvent,
  type TaskState,
} from '@manythreads/shared';
import { isApiError } from '../../api/client';

/*
 * The pure half of the Boards screen (PLAN P6-07): how a board's saved columns line up with the cards the server returned, which moves
 * the screen offers, and how a refusal is worded. Everything here is a function of its arguments, so the rules can be tested without a
 * browser — and the one thing this file never does is decide a move: `moveProblem` only says whether the screen would send it, and the
 * server's answer (409 and the reason) is what the person sees.
 */

export const STATE_LABEL: Readonly<Record<TaskState, string>> = {
  open: 'Open',
  in_progress: 'In progress',
  verify: 'Verify',
  waiting_on_person: 'Waiting on a person',
  done: 'Done',
};

/** What one task read returned, per state the board asks for. */
export type LoadedColumn = { state: TaskState; items: Task[]; total: number };

export type ColumnCards = { column: BoardColumn; cards: Task[]; total: number };

/** Where cards sit on a board: the place of each card kept in a later column of its state, and the number of cards per column. */
export type Placement = { places: ReadonlyMap<string, string>; counts: ReadonlyMap<string, number> };
export const noPlacement: Placement = { places: new Map(), counts: new Map() };

/** The first column of a state: where a card with no place of its own sits. */
export const firstColumnOf = (board: Board, state: TaskState): BoardColumn | undefined => board.columns.find((c) => c.state === state);

/**
 * The column a card is drawn in: its place when that column is still on the board and counts as the card's state, otherwise the first
 * column of its state. Undefined when the board has no column for the state.
 */
export function columnOf(board: Board, task: Task, places: ReadonlyMap<string, string>): BoardColumn | undefined {
  const placed = places.get(task.id);
  const own = placed === undefined ? undefined : board.columns.find((c) => c.id === placed && c.state === task.state);
  return own ?? firstColumnOf(board, task.state);
}

/**
 * The board's columns in their saved order, each with its cards. A column with no read yet (or a failed one) draws empty rather than
 * hiding — a board that silently lost a column would look like the work was gone. The count of a column that is not the first of its state
 * comes from the server (`counts`); the first column's is what is left of the state's total.
 */
export function placeCards(board: Board, loaded: readonly LoadedColumn[], placement: Placement = noPlacement): ColumnCards[] {
  const byState = new Map(loaded.map((l) => [l.state, l]));
  return board.columns.map((column) => {
    const l = byState.get(column.state);
    const cards = (l?.items ?? []).filter((t) => columnOf(board, t, placement.places)?.id === column.id);
    const first = firstColumnOf(board, column.state)?.id === column.id;
    let total: number;
    if (first) {
      const others = board.columns.filter((c) => c.state === column.state && c.id !== column.id).reduce((n, c) => n + (placement.counts.get(c.id) ?? 0), 0);
      total = Math.max(cards.length, (l?.total ?? 0) - others);
    } else {
      total = Math.max(cards.length, placement.counts.get(column.id) ?? 0);
    }
    return { column, cards, total };
  });
}

/** The columns this card may be dragged to: another column of its own state, or a state the transition rules allow. */
export function dropTargets(task: Task, board: Board, currentColumnId?: string): BoardColumn[] {
  const allowed = new Set<TaskState>(TASK_TRANSITIONS[task.state]);
  return board.columns.filter((c) => c.id !== currentColumnId && (c.state === task.state || allowed.has(c.state)));
}

/**
 * Why the screen will not send this move, or null to send it. The checks after the first repeat rules the server enforces (the transition
 * table, a code card's tested sha): keeping them here lets a drag onto an impossible column say why instead of making a request that can only
 * be refused, and the server still has the last word on every move that is sent.
 */
export function moveProblem(task: Task, board: Board, to: BoardColumn, currentColumnId?: string): string | null {
  if (to.id === currentColumnId) return `“${task.title}” is already in ${to.name}.`;
  if (!board.columns.some((c) => c.id === to.id)) return 'This board has no such column.';
  if (to.state === task.state) return null;
  if (!TASK_TRANSITIONS[task.state].includes(to.state)) {
    return `A card in ${STATE_LABEL[task.state]} cannot move to ${STATE_LABEL[to.state]}.`;
  }
  if (task.kind === 'code' && to.state === 'done' && !task.testedSha) {
    return 'A code card needs its tested commit before Done: complete the card with the sha that was tested rather than dragging it.';
  }
  return null;
}

/** The ids with `id` moved `delta` places (clamped to the ends); the same list when it cannot move. */
export function reorder(ids: readonly string[], id: string, delta: number): string[] {
  const from = ids.indexOf(id);
  if (from < 0) return [...ids];
  const to = Math.min(ids.length - 1, Math.max(0, from + delta));
  const out = ids.filter((x) => x !== id);
  out.splice(to, 0, id);
  return out;
}

/** What the polite live region says after a column moved (1-based). */
export const columnMovedText = (name: string, ids: readonly string[], id: string): string => `${name} is now column ${ids.indexOf(id) + 1} of ${ids.length}`;

/** "Coder is working on this", "Coder and Tester are working on this", "3 bots are working on this"; queued bots say "about to". */
export function activityLabel(names: readonly string[], phase: 'running' | 'queued' = 'running'): string {
  const tail = phase === 'running' ? 'working on this' : 'about to work on this';
  if (names.length === 0) return `A bot is ${tail}`;
  if (names.length === 1) return `${names[0]} is ${tail}`;
  if (names.length === 2) return `${names[0]} and ${names[1]} are ${tail}`;
  return `${names.length} bots are ${tail}`;
}

/** The sentence a refused call is shown as: the server's own reason when it sent one (409, 403), otherwise a plain fallback. */
export function refusalText(err: unknown): string {
  if (isApiError(err)) {
    if (err.status === 404) return `That card is no longer on this board. ${err.message}`.trim();
    if (err.message) return err.message;
  }
  if (err instanceof Error && err.message) return err.message;
  return 'The server refused that move.';
}

/**
 * What a board's columns are read with. A channel board shows the cards filed on it (`boardId`); a team board applies its saved filter
 * (unknown keys are ignored, never sent).
 */
export function boardFilter(board: Board): { ownerId?: ActorId; kind?: TaskKind; boardId?: BoardId } {
  if (board.channelId !== null) return { boardId: board.id };
  const out: { ownerId?: ActorId; kind?: TaskKind } = {};
  const f = board.filter;
  // The filter is open data (a saved view may grow a key later): a value that is not a valid id is dropped, never sent as a guess.
  const ownerId = ActorId.safeParse(f['ownerId']);
  if (ownerId.success) out.ownerId = ownerId.data;
  const kind = TaskKind.safeParse(f['kind']);
  if (kind.success) out.kind = kind.data;
  return out;
}

/** The picker's words for a board: a channel board carries its `#channel` (when the channel is known), a team board is just its name. */
export function boardLabel(board: Board, channelNames: ReadonlyMap<string, string>): string {
  const channel = board.channelId === null ? undefined : channelNames.get(board.channelId);
  return channel ? `${board.name} · #${channel.replace(/^#/, '')}` : board.name;
}

/** The channel's Bot Board among the boards attached to it (a person-made board of another name is not it). */
export const botBoardOf = (boards: readonly Board[]): Board | undefined => boards.find((b) => b.channelId !== null && b.name === BOT_BOARD_NAME);

/** Where a board opens in the web app: the Boards screen with that board selected. */
export const boardPath = (teamSlug: string, boardId: string): string => `/t/${teamSlug}/boards?board=${boardId}`;

/** Whoever holds a card, by name: a person from the roster, a bot from the roster. An id nobody on the team knows is said as such. */
export function ownerLabel(ownerId: string | null, roster: readonly RosterMember[], bots: readonly BotSummary[]): string {
  if (ownerId === null) return 'nobody yet';
  const person = roster.find((m) => m.actorId === ownerId);
  if (person) return person.displayName;
  // A card names its holder by ACTOR id; a bot's actor id is `actorId` (its `id` is the bots row, a different uuid).
  const bot = bots.find((b) => b.actorId === ownerId);
  if (bot) return bot.name;
  return 'someone no longer on the team';
}

/** A new card's draft: the form holds text, and the shared schema says what a card needs. */
export type CardDraft = {
  title: string;
  description: string;
  kind: CreateTaskRequest['kind'];
  priority: CreateTaskRequest['priority'];
  branch: string;
};

export const emptyCard = (): CardDraft => ({ title: '', description: '', kind: 'code', priority: 'normal', branch: '' });

/** The branch a new card defaults to: `task/` plus the title, as a git ref can spell it. */
export function branchFor(title: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return slug === '' ? 'task/card' : `task/${slug}`;
}

export type CardBuild = { ok: true; body: CreateTaskRequest } | { ok: false; message: string };

export function cardRequest(draft: CardDraft): CardBuild {
  const parsed = CreateTaskRequest.safeParse({
    title: draft.title,
    description: draft.description,
    kind: draft.kind,
    priority: draft.priority,
    branch: draft.branch.trim(),
  });
  if (parsed.success) return { ok: true, body: parsed.data };
  const issue = parsed.error.issues[0];
  return { ok: false, message: issue?.message ?? 'The card is not complete.' };
}

const text = (data: Record<string, unknown>, key: string): string | undefined => {
  const v = data[key];
  return typeof v === 'string' && v !== '' ? v : undefined;
};

/** One line of a card's history, in words, with `nameOf` resolving the actor (and a handoff's target) from the roster. */
export function eventLine(e: TaskEvent, nameOf: (id: string | null) => string): string {
  const d = e.data as Record<string, unknown>;
  const from = text(d, 'from') as TaskState | undefined;
  const to = text(d, 'to') as TaskState | undefined;
  switch (e.type) {
    case 'created':
      return 'created the card';
    case 'claimed':
      return 'claimed it';
    case 'released':
      return text(d, 'reason') ? `released it (${text(d, 'reason')})` : 'released it';
    case 'state_changed':
      return from && to ? `${STATE_LABEL[from] ?? from} → ${STATE_LABEL[to] ?? to}` : 'moved it';
    case 'handed_off': {
      const target = nameOf(text(d, 'toActorId') ?? null);
      const mode = text(d, 'mode');
      return `handed it to ${target}${mode ? ` (${mode})` : ''}`;
    }
    case 'completed':
      if (text(d, 'mergeSha')) return `pull request #${String(d['pullRequest'] ?? '')} was merged (merge commit ${text(d, 'mergeSha')}), so the card is done`;
      if (d['pullRequest'] !== undefined) return `pull request #${String(d['pullRequest'])} was merged, so the card is done`;
      return text(d, 'testedSha') ? `completed it, tested at ${text(d, 'testedSha')}` : 'moved it to Done';
    case 'reworked':
      return text(d, 'reason') ? `sent it back: ${text(d, 'reason')}` : 'sent it back';
    case 'pull_request_opened':
      return `opened pull request #${String(d['number'] ?? '')}; it waits for a person to merge it`;
    case 'pull_request_closed':
      return text(d, 'reason') ? `pull request #${String(d['pullRequest'] ?? '')} was closed: ${text(d, 'reason')}` : `pull request #${String(d['pullRequest'] ?? '')} was closed`;
    case 'described': {
      const tick = d['tick'] as { nth?: unknown; checked?: unknown } | undefined;
      if (tick && typeof tick.nth === 'number') return `${tick.checked === true ? 'ticked' : 'unticked'} box ${tick.nth + 1} of the checklist`;
      return 'rewrote the description';
    }
    case 'deployed':
      return `deployed to ${text(d, 'environment') ?? 'an environment'}`;
    case 'pull_request_reviewed': {
      const n = String(d['pullRequest'] ?? '');
      const at = text(d, 'headSha')?.slice(0, 12) ?? '';
      const verdict = text(d, 'verdict');
      if (verdict === 'approved') return `approved pull request #${n} at ${at}`;
      if (verdict === 'changes_requested') return `asked for changes on pull request #${n} at ${at}`;
      return `merged pull request #${n} at ${at}`;
    }
    case 'test_site_leased':
      return `took the test site ${text(d, 'host') ?? text(d, 'namespace') ?? ''} for this card`;
    case 'test_site_removed':
      return text(d, 'reason') ? `removed the card's test site: ${text(d, 'reason')}` : "removed the card's test site";
    case 'test_site':
      return text(d, 'url') ? `put the test site at ${text(d, 'url')}` : 'took the test site address off the card';
    default:
      return e.type;
  }
}

// ---- the org chart (P6-07: leads above specialists, mayTag edges) --------------------------------------------

export type OrgPerson = { actorId: string; name: string; role: string; tags: string[]; lead: boolean; personId?: string; avatar?: string | null };
export type OrgBot = { slug: string; name: string; role: string; mayTag: string[]; avatar?: string | null };
export type OrgChartData = { leads: OrgPerson[]; members: OrgPerson[]; bots: OrgBot[] };

/** The team as a chart: the leads first, then everyone else, with the bots and the hands each one may tag. */
export function orgChart(roster: readonly RosterMember[], bots: readonly BotSummary[]): OrgChartData {
  const people: OrgPerson[] = roster
    .map((m) => ({ actorId: m.actorId, name: m.displayName, role: m.role, tags: m.tags, lead: m.role === 'lead', personId: m.personId, avatar: m.avatar }))
    .sort((a, b) => a.name.localeCompare(b.name));
  return {
    leads: people.filter((p) => p.lead),
    members: people.filter((p) => !p.lead),
    bots: bots
      .map((b) => ({ slug: b.slug, name: b.name, role: b.role, mayTag: b.mayTag, avatar: b.avatar }))
      .sort((a, b) => a.name.localeCompare(b.name)),
  };
}

/**
 * How one `handover.mayTag` entry reads in the chart: a bot by its slug, a person by `person:<id>`, or a role by the tag's name (a
 * `BOT.md` writes `reviewer`, and the handoff check matches the person's `role:reviewer`). An entry that names nobody on the team today
 * still shows — the loader kept it, and the chart must not hide a move that will be refused.
 */
export function mayTagLabel(tag: string, people: readonly OrgPerson[], bots: readonly OrgBot[]): string {
  if (tag.startsWith('person:')) return people.find((p) => p.actorId === tag.slice('person:'.length))?.name ?? tag;
  const bot = bots.find((b) => b.slug === tag);
  if (bot) return bot.name;
  if (tag.startsWith('role:')) return tag.slice('role:'.length);
  return tag;
}

/** Whether a `mayTag` entry names anyone on the team today: the chart marks the ones that do not. */
export function mayTagResolves(tag: string, people: readonly OrgPerson[], bots: readonly OrgBot[]): boolean {
  if (tag.startsWith('person:')) return people.some((p) => p.actorId === tag.slice('person:'.length));
  if (bots.some((b) => b.slug === tag)) return true;
  const role = tag.startsWith('role:') ? tag : `role:${tag}`;
  return people.some((p) => p.tags.includes(role));
}

/** Whose cards the board shows (P42-10): everyone's, the reader's own, or the ones nobody holds. Kept in the address as `?who=mine|none`. */
export type BoardWho = 'all' | 'mine' | 'none';
export const BOARD_WHO: readonly BoardWho[] = ['all', 'mine', 'none'];
export const boardWho = (raw: string | null): BoardWho => (raw === 'mine' || raw === 'none' ? raw : 'all');

/** A card passes the bar: its title holds every word typed (any case), and its owner is the one chosen. `me` is the reader's actor id (unknown: "Mine" shows nothing). */
export function cardPasses(card: Pick<Task, 'title' | 'ownerId'>, text: string, who: BoardWho, me: string | null): boolean {
  if (who === 'mine' && (me === null || card.ownerId !== me)) return false;
  if (who === 'none' && card.ownerId !== null) return false;
  const words = text.toLowerCase().split(/\s+/).filter((w) => w !== '');
  const title = card.title.toLowerCase();
  return words.every((w) => title.includes(w));
}

/** The Done column shows its newest cards, and the rest after "Show older": at most this many. */
export const DONE_SHOWN = 10;

/** The cards a column draws: a Done column holds back everything past the newest ten until asked (a bar that filters shows all matches). */
export function shownCards<T>(state: TaskState, cards: readonly T[], opts: { older: boolean; filtering: boolean }): { shown: T[]; hidden: number } {
  if (state !== 'done' || opts.older || opts.filtering || cards.length <= DONE_SHOWN) return { shown: [...cards], hidden: 0 };
  return { shown: cards.slice(0, DONE_SHOWN), hidden: cards.length - DONE_SHOWN };
}
