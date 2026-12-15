import { describe, expect, it } from 'vitest';
import { defaultExplainer, effectiveDefault, egressChanged, groupDefaultsNote, patternTestWords, presetLabel } from './format';

describe('what "Workspace default" comes to', () => {
  it('names the Guard setting and says what a match does under it', () => {
    expect(presetLabel('standard')).toBe('Standard');
    expect(presetLabel('nonsense')).toBeNull();
    expect(presetLabel(null)).toBeNull();
    expect(effectiveDefault('standard')).toEqual({ words: 'Hidden', source: 'LLM > Guard: Standard' });
    expect(effectiveDefault('strict-egress').words).toBe('Hidden');
    expect(effectiveDefault('customer-facing')).toEqual({ words: 'Stopped in model calls, hidden in tool calls', source: 'LLM > Guard: Customer-facing' });
  });
  it('says only what it knows while the Guard setting is not loaded', () => {
    expect(effectiveDefault(null)).toEqual({ words: 'Follows LLM > Guard', source: null });
    expect(defaultExplainer(null)).not.toContain('Today');
    expect(defaultExplainer('standard')).toContain('now Standard');
    expect(defaultExplainer('customer-facing')).toContain('is stopped');
  });
});

describe('what each group does until switched on', () => {
  it('lists the off kinds and the ones that follow the default, from the shared detector list', () => {
    expect(groupDefaultsNote('personal')).toBe('Off until switched on: Email addresses, Phone numbers, Bank account numbers (IBAN). Payment card numbers follow the workspace default.');
    expect(groupDefaultsNote('secrets')).toContain('Off until switched on: Passwords and secrets in code.');
    expect(groupDefaultsNote('secrets')).toContain('follow the workspace default');
  });
});

describe('trying a pattern', () => {
  it('reports only a count', () => {
    expect(patternTestWords({ outcome: 'redact', text: '', findings: [{ rule: 'test', count: 2 }, { rule: 'api-key', count: 1 }] })).toBe('Matches 2 times in this sample.');
    expect(patternTestWords({ outcome: 'redact', text: '', findings: [{ rule: 'test', count: 1 }] })).toBe('Matches 1 time in this sample.');
    expect(patternTestWords({ outcome: 'allow', text: '', findings: [] })).toBe('No match in this sample.');
  });
});

describe('a team limit has changed', () => {
  const saved = { enforce: false, hosts: ['api.github.com'], proxyUrl: null };
  it('is unchanged when the same hosts come back in another order or case', () => {
    expect(egressChanged(saved, { enforce: false, hosts: ['API.github.com'], proxyUrl: null })).toBe(false);
  });
  it('sees the switch, a host and the proxy', () => {
    expect(egressChanged(saved, { enforce: true, hosts: ['api.github.com'], proxyUrl: null })).toBe(true);
    expect(egressChanged(saved, { enforce: false, hosts: [], proxyUrl: null })).toBe(true);
    expect(egressChanged(saved, { enforce: false, hosts: ['api.github.com'], proxyUrl: 'http://proxy.example:3128' })).toBe(true);
  });
});
