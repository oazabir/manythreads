import { describe, expect, it } from 'vitest';
import { activeDomains, openProviders, providerState, splitDomains } from './signInWords';

describe('providerState', () => {
  it('says On, Off, or Discovery failed with the reason', () => {
    expect(providerState({ enabled: true, disabledReason: null })).toEqual({ tone: 'ok', word: 'On', reason: null });
    expect(providerState({ enabled: false, disabledReason: null })).toEqual({ tone: 'off', word: 'Off', reason: null });
    expect(providerState({ enabled: false, disabledReason: 'The issuer did not answer.' })).toEqual({ tone: 'bad', word: 'Discovery failed', reason: 'The issuer did not answer.' });
  });
});

describe('domains of the providers that are on', () => {
  const list = [
    { enabled: true, allowedDomains: ['kahf.co', 'kahf.example'], label: 'Google Workspace' },
    { enabled: false, allowedDomains: ['off.example'], label: 'Old' },
    { enabled: true, allowedDomains: ['kahf.co'], label: 'Entra' },
    { enabled: true, allowedDomains: [], label: 'Acme SSO' },
  ];
  it('lists each domain once and skips providers that are off', () => {
    expect(activeDomains(list)).toEqual(['kahf.co', 'kahf.example']);
  });
  it('names the providers that accept any address', () => {
    expect(openProviders(list)).toEqual(['Acme SSO']);
    expect(openProviders([])).toEqual([]);
  });
  it('splits typed domains on commas, spaces and semicolons', () => {
    expect(splitDomains('kahf.co, kahf.example;  other.org\nthird.net')).toEqual(['kahf.co', 'kahf.example', 'other.org', 'third.net']);
    expect(splitDomains('  ')).toEqual([]);
  });
});
