import { describe, expect, it } from 'vitest';
import { BUILT_PROVIDERS, firstToOpen, listWords, missingSecrets, SETUP_PLAN, setUpBlocker } from './words';

const GUID = '0b3f9a52-1c4e-4d7a-9a10-5e2f6b7c8d90';

describe('chat apps: what Set up needs', () => {
  it('names the missing id for WhatsApp and Teams first', () => {
    expect(setUpBlocker('whatsapp', 'WhatsApp', '')).toBe('Enter the Phone number id to continue.');
    expect(setUpBlocker('teams', 'Microsoft Teams', '')).toBe('Enter the Application (client) id to continue.');
  });
  it('asks for the credentials before the name, on every channel', () => {
    expect(setUpBlocker('telegram', 'Telegram', '')).toBe('Enter the Bot token to continue.');
    expect(setUpBlocker('slack', 'Slack', '', { botToken: 'xoxb-12345' })).toBe('Enter the Signing secret to continue.');
    expect(setUpBlocker('whatsapp', 'WhatsApp', '123456789', { botToken: 'token-123', appSecret: 'secret-123' })).toBe('Enter the Verify word to continue.');
    expect(setUpBlocker('telegram', 'Telegram', '', { botToken: 'short' })).toBe('The Bot token must be at least 8 characters.');
  });
  it('asks for a name last', () => {
    expect(setUpBlocker('telegram', '  ', '', { botToken: '123456:ABCDEF' })).toBe('Enter a name to continue.');
    expect(setUpBlocker('telegram', 'Telegram', '', { botToken: '123456:ABCDEF' })).toBeNull();
  });
  it('checks the shape of the Teams application id as the server does', () => {
    expect(setUpBlocker('teams', 'Teams', 'not-a-guid')).toMatch(/long id with dashes/);
    expect(setUpBlocker('teams', 'Teams', GUID, { botToken: 'client-secret-1' })).toBeNull();
  });
  it('lists what is still to be pasted before an app can be turned on', () => {
    expect(missingSecrets('whatsapp', [])).toEqual(['Access token', 'App secret', 'Verify word']);
    expect(missingSecrets('whatsapp', ['bot_token', 'app_secret'])).toEqual(['Verify word']);
    expect(missingSecrets('slack', ['bot_token'])).toEqual(['Signing secret']);
    expect(missingSecrets('telegram', ['bot_token'])).toEqual([]);
  });
  it('writes a list in plain words', () => {
    expect(listWords(['A'])).toBe('A');
    expect(listWords(['A', 'B'])).toBe('A and B');
    expect(listWords(['A', 'B', 'C'])).toBe('A, B and C');
  });
  it('has a what-you-need list and three steps for every channel', () => {
    for (const p of BUILT_PROVIDERS) {
      expect(SETUP_PLAN[p].need.length).toBeGreaterThan(0);
      expect(SETUP_PLAN[p].steps).toHaveLength(3);
    }
  });
  it('opens the app with a problem first, else the first one not set up, else none', () => {
    const acc = (provider: 'telegram' | 'whatsapp' | 'slack' | 'teams', status: 'on' | 'off' | 'attention' = 'on', lastError: string | null = null) => ({ provider, status, lastError });
    expect(firstToOpen([])).toBe('telegram');
    expect(firstToOpen([acc('telegram')])).toBe('whatsapp');
    expect(firstToOpen([acc('telegram'), acc('slack', 'off', 'Add the token first.')])).toBe('slack');
    expect(firstToOpen([acc('telegram'), acc('whatsapp'), acc('slack'), acc('teams')])).toBeNull();
  });
});
