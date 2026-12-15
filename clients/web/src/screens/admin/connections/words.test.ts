import { describe, expect, it } from 'vitest';
import type { ConnectionPersonRow, ConnectorHealthRow } from '@manythreads/shared';
import { connectorName, filterPeople, healthTotals, lastUsedLine, notConnectedYet, peopleHref, stateFromParam, stateLook } from './words';

const row = (o: Partial<ConnectorHealthRow>): ConnectorHealthRow => ({ connector: 'google', area: 'connections', people: 2, shared: 0, needsReconnect: 0, calls7d: 10, failures7d: 0, refused7d: {}, lastUsedAt: null, problem: null, ...o }) as ConnectorHealthRow;
const person = (o: Partial<ConnectionPersonRow>): ConnectionPersonRow => ({ connectionId: 'c1', personId: 'p1', personName: 'Lena Ortiz', connector: 'microsoft', state: 'ok', services: [], connectedAt: '2026-12-01T00:00:00Z', refreshedAt: null, lastUsedOn: null, ...o }) as ConnectionPersonRow;

describe('connected apps words', () => {
  it('adds up the sign-ins to redo and the failed calls', () => {
    const t = healthTotals([row({ needsReconnect: 2, failures7d: 1 }), row({ connector: 'microsoft', needsReconnect: 1, failures7d: 0 }), row({ area: 'bridges', connector: 'telegram', failures7d: 4 })]);
    expect(t.reconnect).toBe(3);
    expect(t.failed).toBe(5);
    expect(t.services).toEqual([connectorName('google'), connectorName('microsoft')]);
  });
  it('says nothing is wrong when every count is zero', () => {
    expect(healthTotals([row({})])).toEqual({ reconnect: 0, failed: 0, services: [] });
  });
  it('links to the People tab with the service and the state', () => {
    expect(peopleHref('google', 'needs_reconnect')).toBe(`/settings/workspace/connections?tab=people&q=${encodeURIComponent(connectorName('google')).replace(/%20/g, '+')}&state=needs_reconnect`);
    expect(peopleHref()).toBe('/settings/workspace/connections?tab=people');
  });
  it('filters people by word and by state', () => {
    const rows = [person({}), person({ connectionId: 'c2', personName: 'Omar', connector: 'google', state: 'needs_reconnect' })];
    expect(filterPeople(rows, '', null)).toHaveLength(2);
    expect(filterPeople(rows, 'google', null).map((r) => r.personName)).toEqual(['Omar']);
    expect(filterPeople(rows, '', 'needs_reconnect')).toHaveLength(1);
    expect(filterPeople(rows, 'lena', 'needs_reconnect')).toHaveLength(0);
  });
  it('reads a state from the address and ignores anything else', () => {
    expect(stateFromParam('needs_reconnect')).toBe('needs_reconnect');
    expect(stateFromParam('nonsense')).toBeNull();
    expect(stateFromParam(null)).toBeNull();
  });
  it('names the services nobody connected yet, and not the ones in use', () => {
    const left = notConnectedYet([row({ connector: 'google' })]);
    expect(left).not.toContain(connectorName('google'));
    expect(left.length).toBeGreaterThan(0);
    // servers are not apps, and chat apps have their own page
    for (const name of ['Servers over SSH', 'Kubernetes cluster', 'Slack', 'Telegram', 'WhatsApp Business', 'Microsoft Teams']) expect(left).not.toContain(name);
    expect(left).toContain('Jira');
  });
  it('writes the last use as a day with its year, in UTC', () => {
    expect(lastUsedLine('2026-12-09T00:00:00.000Z')).toBe('Used on 9 Dec 2026');
    expect(lastUsedLine(null)).toBe('Not used yet');
  });
  it('gives each state a tone and a word', () => {
    expect(stateLook('needs_reconnect')).toEqual({ tone: 'warn', label: 'Has to sign in again' });
    expect(stateLook('ok').tone).toBe('ok');
  });
});
