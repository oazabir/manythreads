import type { z } from 'zod';

/**
 * One operation a bot can ask the app to carry out for the person it is talking to (PLAN P46-02). It is a tool of a bot, and it is one of the app's own API routes:
 * the call is made as the person who asked (`ctx.api`, the door), so the route's role check and row-level security decide, never this plugin.
 */
export interface Operation<I extends z.ZodType = z.ZodType> {
  /** `namespace.verb`: the capability a bot's BOT.md grants and the tool the model sees. Never destructive. */
  name: string;
  /** What it does, written for a model: when to use it, what it needs, what it answers. */
  description: string;
  /** A read changes nothing and runs at once; a write may wait for a person (see `approval`) and is held back in a rehearsal. */
  kind: 'read' | 'write';
  /** `always`: the call waits as a card in Approvals until a second person approves it. `never`: it runs at once. Reads are `never`. A function decides per call. An admin can add `needsApproval` in a bot's definition on top. */
  approval: 'never' | 'always' | ((input: z.infer<I>) => 'never' | 'always');
  /**
   * The repository files this call is about to change. Before the call runs, a copy of each (as it is now) is saved into the team's `backups/<time>/` folder, as the person who asked;
   * when a copy cannot be saved the call does not run. A path that does not exist yet has nothing to copy. Left out: the operation changes nothing a copy would keep.
   */
  backup?: (input: z.infer<I>) => string[];
  /** The arguments have an optional `team`; a call that leaves it out means the team this run belongs to. */
  needsTeam?: boolean;
  /** The arguments the model sends. A strict object: an unknown name is refused, so the model cannot send a field the route would ignore. */
  input: I;
  /** The route this calls, exactly as it is registered. */
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  route: string;
  /** From the arguments to the parts of the request. */
  request(input: z.infer<I>): { params?: Record<string, string>; query?: Record<string, string>; body?: unknown };
  /** For `approval: 'always'`: how the card reads, in plain words, built from what the call will do (never the model's free text alone). */
  card?(input: z.infer<I>): { summary: string; preview: Record<string, unknown> };
  /** What the model is told when the route answered 2xx. Default: the route's body as it is. Keep it short: lists are cut to what a model needs. */
  answer?(body: unknown): unknown;
}

/** What an operation does with this call: waits for a person or runs at once. */
export const approvalOf = <I extends z.ZodType>(op: Operation<I>, input: z.infer<I>): 'never' | 'always' => (typeof op.approval === 'function' ? op.approval(input) : op.approval);

/** Binds the argument type, so an operation is written without repeating it. */
export const operation = <I extends z.ZodType>(op: Operation<I>): Operation<I> => op;

/** Every list a route answers is cut to this many items before a model reads it. */
export const MAX_ITEMS = 200;

/** Cuts every array of an answer to `MAX_ITEMS` and says so, so a model never works from a silently shortened list. */
export function clipLists(body: unknown): unknown {
  if (Array.isArray(body)) return body.length > MAX_ITEMS ? [...body.slice(0, MAX_ITEMS).map(clipLists), { note: `${body.length - MAX_ITEMS} more not shown` }] : body.map(clipLists);
  if (body !== null && typeof body === 'object') return Object.fromEntries(Object.entries(body as Record<string, unknown>).map(([k, v]) => [k, clipLists(v)]));
  return body;
}
