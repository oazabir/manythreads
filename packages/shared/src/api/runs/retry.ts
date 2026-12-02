import { z } from 'zod';
import { RunId } from '../../ids.ts';
import type { ApiRoute } from '../client/route.ts';

// "Try again" on a run that failed (PLAN P42-02): one press starts a new run with the same bot, in the same thread, for the message that started the failed one.

export const RunRetryPathParams = z.object({ runId: RunId });
export type RunRetryPathParams = z.infer<typeof RunRetryPathParams>;

/** `confirm`: the failed run had already taken steps (it may have changed something), and the person has been told so and still wants it run again. */
export const RunRetryRequest = z.strictObject({ confirm: z.boolean().default(false) });
export type RunRetryRequest = z.infer<typeof RunRetryRequest>;

/**
 * `started`: a new run was queued. `needsConfirm` with `steps`: nothing was started because the failed run had done `steps` steps; ask the person, then send the same request with
 * `confirm: true`. A run that cannot be tried again (not failed, not theirs, already tried, did not start from a message) is a 404, a run still working in that thread a 409.
 */
export const RunRetryResponse = z.object({ started: z.boolean(), needsConfirm: z.boolean(), steps: z.number().int().nonnegative() });
export type RunRetryResponse = z.infer<typeof RunRetryResponse>;
export const retryRunRoute = { method: 'POST', path: '/api/runs/:runId/retry' } as const satisfies ApiRoute;
