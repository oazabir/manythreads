import { describe, expect, it } from 'vitest';
import { toLlmLimit, type LlmLimitRow } from '../src/rows.ts';

// P56-01: the list of limits carries what each budget has spent in its window, so the page can draw "$0.15 of $25.00 this month". Pure mapping, no database.

const row: LlmLimitRow = {
  id: '00000000-0000-7000-8000-000000000020',
  workspace_id: '00000000-0000-7000-8000-000000000001',
  scope: 'workspace',
  team_id: null,
  bot_id: null,
  budget_window: 'month',
  limit_usd: '25.0000',
  requests_per_minute: null,
  updated_at: new Date('2026-12-01T00:00:00.000Z'),
};

describe('toLlmLimit', () => {
  it('leaves the spend out of a limit that was just saved or deleted', () => {
    expect('spentUsd' in toLlmLimit(row)).toBe(false);
  });

  it('carries the spend of the current window when the list asks for it', () => {
    expect(toLlmLimit(row, 0.15)).toMatchObject({ limitUsd: 25, spentUsd: 0.15 });
  });

  it('says null for a row whose spend has no calendar window (a session) or that has no budget', () => {
    expect(toLlmLimit({ ...row, scope: 'session', bot_id: '00000000-0000-7000-8000-000000000030' }, null).spentUsd).toBeNull();
  });
});
