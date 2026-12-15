import { describe, expect, it } from 'vitest';
import type { LlmProvider } from '@manythreads/shared';
import { aliasesOnProvider, formOf, nameList, providerPatch, removeWords, turnOffWords } from './providerEdit';

const AT = '2026-03-01T00:00:00.000Z';
const provider = (over: Partial<LlmProvider> = {}): LlmProvider => ({
  id: '00000000-0000-7000-8000-000000000010',
  workspaceId: '00000000-0000-7000-8000-000000000001',
  name: 'Anthropic',
  kind: 'anthropic',
  apiBase: null,
  apiVersion: null,
  enabled: true,
  local: false,
  hasSecret: true,
  createdAt: AT,
  updatedAt: AT,
  ...over,
} as LlmProvider);

describe('what the provider Edit dialog sends', () => {
  it('sends nothing when nothing changed', () => {
    const p = provider();
    expect(providerPatch(p, formOf(p))).toBeNull();
  });

  it('sends only the fields that changed', () => {
    const p = provider();
    expect(providerPatch(p, { ...formOf(p), name: ' Anthropic (prod) ' })).toEqual({ name: 'Anthropic (prod)' });
  });

  it('rotates the key without ever holding the old one, and clears it only on request', () => {
    const p = provider();
    expect(providerPatch(p, { ...formOf(p), newKey: ' sk-new ' })).toEqual({ apiKey: 'sk-new' });
    expect(providerPatch(p, { ...formOf(p), removeKey: true })).toEqual({ apiKey: '' });
    // a typed key wins over "remove"
    expect(providerPatch(p, { ...formOf(p), removeKey: true, newKey: 'sk-new' })).toEqual({ apiKey: 'sk-new' });
    // nothing to remove when no key is stored
    const none = provider({ hasSecret: false });
    expect(providerPatch(none, { ...formOf(none), removeKey: true })).toBeNull();
  });

  it('sends the Local answer with a new base URL, because the server clears it on a new address', () => {
    const p = provider({ local: true, apiBase: 'http://models.internal:8000' });
    expect(providerPatch(p, { ...formOf(p), apiBase: 'http://models.internal:9000' })).toEqual({ apiBase: 'http://models.internal:9000', local: true });
    expect(providerPatch(p, { ...formOf(p), apiBase: '', local: false })).toEqual({ apiBase: null, local: false });
  });

  it('empties the API version with null', () => {
    const p = provider({ kind: 'azure', apiVersion: '2024-06-01' });
    expect(providerPatch(p, { ...formOf(p), apiVersion: '' })).toEqual({ apiVersion: null });
  });
});

describe('the confirmations name the aliases that depend on a provider', () => {
  const aliases = [
    { alias: 'smart', providerId: 'p1' },
    { alias: 'fast', providerId: 'p1' },
    { alias: 'embed', providerId: 'p2' },
    { alias: 'code', providerId: null },
  ] as const;

  it('finds the aliases bound to it by name', () => {
    expect(aliasesOnProvider({ id: 'p1' }, aliases)).toEqual(['smart', 'fast']);
    expect(aliasesOnProvider({ id: 'p3' }, aliases)).toEqual([]);
  });

  it('writes a list of names in plain words', () => {
    expect(nameList([])).toBe('');
    expect(nameList(['smart'])).toBe('smart');
    expect(nameList(['smart', 'fast'])).toBe('smart and fast');
    expect(nameList(['smart', 'fast', 'embed'])).toBe('smart, fast and embed');
  });

  it('says what switching off and removing do, with the names', () => {
    expect(turnOffWords({ name: 'Anthropic' }, ['smart', 'fast'])).toMatch(/aliases smart and fast are bound to it/);
    expect(turnOffWords({ name: 'Anthropic' }, [])).toMatch(/No alias is bound/);
    expect(removeWords({ name: 'Anthropic' }, ['smart'])).toMatch(/the alias bound to it: smart/);
    expect(removeWords({ name: 'Anthropic' }, [])).toMatch(/cannot be undone/);
  });
});
