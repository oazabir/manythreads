import { describe, expect, it } from 'vitest';
import { AUDIT_ACTIONS, ExportAuditRequest, ListAuditQuery } from '@manythreads/shared';
import type { AuditEntry } from '@manythreads/shared';
import { NO_FILTERS, actionsIn, actionWords, auditCsv, csvField, csvFileName, exportFileName, filterCount, rowDetails, startOfDay, startOfNextDay, targetWords, toExportRequest, toQuery, verifyCommands, type AuditFilters } from '../src/screens/audit/format';

const f = (over: Partial<AuditFilters>): AuditFilters => ({ ...NO_FILTERS, ...over });

describe('audit filters to a request', () => {
  it('sends only what is set, and a custom range as whole days in UTC', () => {
    expect(toQuery(NO_FILTERS)).toEqual({});
    const q = toQuery(f({ category: 'approvals', outcome: 'withheld', range: 'custom', from: '2026-10-01', to: '2026-10-03' }));
    expect(q).toEqual({ category: 'approvals', outcome: 'withheld', from: '2026-10-01T00:00:00.000Z', to: '2026-10-04T00:00:00.000Z' });
    expect(ListAuditQuery.safeParse(q).success).toBe(true);
  });

  it('ignores typed days unless the range is custom, and counts a ready-made range back from now', () => {
    expect(toQuery(f({ from: '2026-10-01', to: '2026-10-03' }))).toEqual({});
    const now = new Date('2026-12-15T12:00:00.000Z');
    expect(toQuery(f({ range: '24h' }), now)).toEqual({ from: '2026-12-14T12:00:00.000Z' });
    expect(toQuery(f({ range: '7d' }), now)).toEqual({ from: '2026-12-08T12:00:00.000Z' });
    expect(toQuery(f({ range: '30d' }), now)).toEqual({ from: '2026-11-15T12:00:00.000Z' });
    expect(toQuery(f({ range: 'custom' }), now)).toEqual({});
  });

  it('sends the search words trimmed, and counts the filters that are on', () => {
    expect(toQuery(f({ q: '  alias ' }))).toEqual({ q: 'alias' });
    expect(ListAuditQuery.safeParse(toQuery(f({ q: 'alias' }))).success).toBe(true);
    expect(filterCount(NO_FILTERS)).toBe(0);
    expect(filterCount(f({ q: 'x', range: '7d', outcome: 'failed', from: '2026-10-01' }))).toBe(3);
  });

  it('ignores a date that is not a date', () => {
    expect(startOfDay('soon')).toBeUndefined();
    expect(startOfNextDay('')).toBeUndefined();
    expect(toQuery(f({ range: 'custom', from: 'x', to: 'y' }))).toEqual({});
  });

  it('keeps a typed year the server cannot take out of the request, and reads a short year as itself', () => {
    expect(startOfDay('0000-05-01')).toBeUndefined();
    expect(startOfDay('275760-01-01')).toBeUndefined();
    expect(startOfNextDay('9999-12-31')).toBeUndefined(); // the day after is year 10000
    expect(startOfDay('0099-05-01')).toMatch(/^0099-/); // not 1999
    expect(toQuery(f({ range: 'custom', from: '0000-05-01', to: '9999-12-31' }))).toEqual({});
    const q = toQuery(f({ range: 'custom', from: '0100-06-15', to: '9999-06-15' }));
    expect(ListAuditQuery.safeParse(q).success).toBe(true);
    expect(startOfNextDay('2026-02-28')).toBe('2026-03-01T00:00:00.000Z');
  });

  it('makes an export request without a page marker or a limit, which the export refuses', () => {
    const req = toExportRequest(f({ actor: '0190a000-0000-7000-8000-000000000001', team: '0190a000-0000-7000-8000-000000000002' }));
    expect(req).toEqual({ actor: '0190a000-0000-7000-8000-000000000001', team: '0190a000-0000-7000-8000-000000000002' });
    expect(ExportAuditRequest.safeParse(req).success).toBe(true);
  });
});

describe('audit words', () => {
  it('offers the actions of one group, or all of them', () => {
    expect(actionsIn('').length).toBe(Object.keys(AUDIT_ACTIONS).length);
    expect(actionsIn('approvals').map((a) => a.value).sort()).toEqual(['approval.decided', 'approval.requested', 'approval.resumed']);
  });

  it('describes a row in plain words', () => {
    expect(actionWords({ action: 'proposal.applied' })).toBe('Applied a proposal');
    expect(actionWords({ action: 'something.new' })).toBe('something.new');
    expect(targetWords({ target: { kind: 'proposal', id: 'x', label: 'TEAM.md' } })).toBe('proposal: TEAM.md');
    expect(targetWords({ target: { kind: 'model_alias', id: 'smart', label: null } })).toBe('model alias');
    expect(targetWords({ target: { kind: null, id: null, label: null } })).toBe('—');
  });

  it('names the download after the day and shows the two commands that check it', () => {
    expect(exportFileName(new Date('2026-10-30T08:00:00Z'))).toBe('manythreads-audit-2026-10-30.ndjson');
    const cmds = verifyCommands('a.ndjson');
    expect(cmds[0]).toContain('base64 -d');
    expect(cmds[1]).toContain('-rawin -in a.ndjson');
  });
});

const entry = (over: Partial<AuditEntry> = {}): AuditEntry => ({
  id: '0190a000-0000-7000-8000-0000000000aa' as AuditEntry['id'],
  occurredAt: '2026-12-15T13:24:00.000Z' as AuditEntry['occurredAt'],
  actor: { id: null, kind: 'system', name: 'System' },
  category: 'settings',
  action: 'model_alias.tested',
  target: { kind: 'model_alias', id: 'smart', label: 'smart' },
  team: null,
  outcome: 'failed',
  reason: 'Did not answer: auth',
  source: 'event',
  ...over,
});

describe('the CSV file and the row details', () => {
  it('quotes what needs it and defuses a cell a spreadsheet would run as a formula', () => {
    expect(csvField('plain')).toBe('plain');
    expect(csvField('a,b')).toBe('"a,b"');
    expect(csvField('say "hi"')).toBe('"say ""hi"""');
    expect(csvField('=SUM(A1)')).toBe("'=SUM(A1)");
    expect(csvField('-1+1')).toBe("'-1+1");
    expect(csvField('line\nbreak')).toBe('"line\nbreak"');
  });

  it('writes a header and the rows oldest first, in the same words and zone as the table', () => {
    const csv = auditCsv([entry({ occurredAt: '2026-12-15T14:00:00.000Z' as AuditEntry['occurredAt'] }), entry()]);
    const lines = csv.trim().split('\r\n');
    expect(lines[0]).toBe('When (UTC),Who,Who is,Did what,To what,Team,Outcome,Reason,Row id');
    expect(lines[1]).toContain('"15 Dec 2026, 13:24 UTC",System,system,Tested a model alias,model alias: smart,,Failed,Did not answer: auth');
    expect(lines[2]).toContain('15 Dec 2026, 14:00 UTC');
    expect(csvFileName(new Date('2026-12-15T08:00:00Z'))).toBe('manythreads-audit-2026-12-15.csv');
  });

  it('lists the details of a row, with the whole target and the row id, and no address (the log keeps none)', () => {
    const d = rowDetails(entry({ team: { id: '0190a000-0000-7000-8000-0000000000bb', name: 'Engineering' } }));
    const labels = d.map((x) => x.label);
    expect(labels).toEqual(expect.arrayContaining(['Row id', 'Action code', 'Who', 'To what', 'Team', 'Reason']));
    expect(d.find((x) => x.label === 'To what')!.value).toBe('model alias · smart · id smart');
    expect(labels.join(' ').toLowerCase()).not.toContain('address');
  });
});
