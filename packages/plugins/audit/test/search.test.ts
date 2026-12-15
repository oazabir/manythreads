import { describe, expect, it } from 'vitest';
import { actionsMatching, likeContains, whereOf } from '../src/rows.ts';

// The search box of the Audit page (P56-01): words go to SQL as a parameter, wildcards are taken literally, and the action's plain words are searched too.

const W = '00000000-0000-4000-8000-000000000001';

describe('the audit search', () => {
  it('takes % and _ and the escape character literally', () => {
    expect(likeContains('100%')).toBe('%100\\%%');
    expect(likeContains('a_b')).toBe('%a\\_b%');
    expect(likeContains('a\\b')).toBe('%a\\\\b%');
  });

  it('finds the actions whose plain words contain the search words, in any letter case', () => {
    expect(actionsMatching('signed in')).toContain('sign_in.succeeded');
    expect(actionsMatching('TESTED A MODEL')).toContain('model_alias.tested');
    expect(actionsMatching('no such words anywhere')).toEqual([]);
  });

  it('adds one clause with its two parameters after the workspace, and none without words', () => {
    const none = whereOf(W, {});
    expect(none.clauses).toHaveLength(1);
    const found = whereOf(W, { q: 'alias', outcome: 'failed' });
    expect(found.values[0]).toBe(W);
    expect(found.values).toContain('%alias%');
    expect(found.clauses.some((c) => c.includes('ILIKE $3') && c.includes('= ANY($4::text[])'))).toBe(true);
  });

  it('never puts the words into the SQL text itself', () => {
    const { clauses } = whereOf(W, { q: "x'; DROP TABLE app.audit_events; --" });
    expect(clauses.join(' ')).not.toContain('DROP');
  });
});
