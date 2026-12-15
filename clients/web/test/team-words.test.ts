import { describe, expect, it } from 'vitest';
import { ARCHIVED_PAGE, appliedLine, channelKey, dayWords, matchChannels, membersLine, loseToolsSentence, rosterLede, storedLine, templateDrift, usedByLine, versionLine } from '../src/screens/team/teamWords';

const def = {
  channels: [{ name: '#general' }, { name: '#dev' }, { name: '#releases' }],
  bots: [{ slug: 'brain', name: 'Brain' }, { slug: 'coder', name: 'Coder' }],
  roleTags: ['role:on-call'],
};

describe('team words', () => {
  it('counts the real people and bots in the lede', () => {
    expect(rosterLede(3, 12)).toBe('3 people and 12 bots. This team’s memory is kept apart and is not readable from other teams.');
    expect(rosterLede(1, 1)).toContain('1 person and 1 bot.');
    expect(rosterLede(2, null)).toContain('2 people.');
  });

  it('compares channel names with and without the hash', () => {
    expect(channelKey('#General')).toBe('general');
    expect(channelKey('dev')).toBe('dev');
  });

  it('finds what the template names and the live team lacks, and the extras', () => {
    const d = templateDrift(def, { channels: ['general', 'dev', 'random'], bots: ['brain', 'researcher'], tags: [] });
    expect(d.missingChannels).toEqual(['#releases']);
    expect(d.missingBots).toEqual([{ slug: 'coder', name: 'Coder' }]);
    expect(d.missingTags).toEqual(['role:on-call']);
    expect(d.extraChannels).toEqual(['random']);
    expect(d.extraBots).toEqual(['researcher']);
    expect(d.inSync).toBe(false);
  });

  it('is in sync when nothing the template names is missing, even with extras', () => {
    const d = templateDrift(def, { channels: ['#general', 'dev', 'releases', 'extra'], bots: ['brain', 'coder', 'extra-bot'], tags: ['role:on-call'] });
    expect(d.inSync).toBe(true);
    expect(d.extraChannels).toEqual(['extra']);
  });

  it('writes the applied line with the day, the time and the zone', () => {
    expect(appliedLine('Engineering', '2026-12-09T20:15:00Z', 1)).toBe('Applied to Engineering on 9 Dec 2026, 20:15 UTC, version v1.');
    expect(appliedLine('Engineering', 'nonsense', 2)).toBe('Applied to Engineering, version v2.');
  });

  it('says whether a newer template version exists', () => {
    expect(versionLine(1, 2)).toEqual({ newer: true, text: 'A newer version, v2, is available. This team holds v1.' });
    expect(versionLine(2, 2).newer).toBe(false);
    expect(versionLine(1, null).text).toBe('This team holds version v1 of the template.');
  });

  it('names the bots that use a connection', () => {
    expect(usedByLine([])).toBe('No bot uses this connection yet.');
    expect(usedByLine([{ slug: 'a', name: 'Alpha', tools: [] }])).toBe('Used by Alpha.');
    const many = ['A', 'B', 'C', 'D', 'E'].map((n) => ({ slug: n.toLowerCase(), name: n, tools: [] }));
    expect(usedByLine(many)).toBe('Used by A, B, C and 2 others.');
  });

  it('warns what bots lose', () => {
    expect(loseToolsSentence([])).toBe('No bot uses it now.');
    expect(loseToolsSentence([{ slug: 'a', name: 'Alpha', tools: ['email.read', 'email.send'] }])).toBe('1 bot uses this: Alpha. It will lose 2 tools.');
    expect(loseToolsSentence([{ slug: 'a', name: 'Alpha', tools: ['email.read'] }, { slug: 'b', name: 'Beta', tools: ['email.read'] }])).toBe('2 bots use this: Alpha, Beta. They will lose 1 tool.');
  });

  it('writes a day as today, yesterday or the date', () => {
    const now = Date.parse('2026-12-15T10:00:00Z');
    expect(dayWords('2026-12-15', now)).toBe('today');
    expect(dayWords('2026-12-14', now)).toBe('yesterday');
    expect(dayWords('2026-12-01', now)).toBe('1 Dec 2026');
  });

  it('writes who stored the credential and when it was last used, leaving out what is unknown', () => {
    const now = Date.parse('2026-12-15T10:00:00Z');
    expect(storedLine({ ownerName: 'Omar', credentialStoredAt: '2026-12-03T09:00:00Z', lastUsedOn: '2026-12-15' }, now)).toBe('Stored by Omar on 3 Dec 2026 · last used today');
    expect(storedLine({ ownerName: null, credentialStoredAt: '2026-12-03T09:00:00Z', lastUsedOn: null }, now)).toBe('Stored on 3 Dec 2026 · not used yet');
    expect(storedLine({ ownerName: 'Omar', credentialStoredAt: null, lastUsedOn: null }, now)).toBe('Set up by Omar');
    expect(storedLine(undefined)).toBe('');
  });

  it('explains a channel with nobody in it', () => {
    expect(membersLine(3, false)).toBe('3 members');
    expect(membersLine(0, false)).toBe('Nobody has joined yet');
    expect(membersLine(0, true)).toBe('Nobody is in it');
  });

  it('filters archived channels by name or purpose and pages them by twenty', () => {
    const list = [{ name: 'test', purpose: '' }, { name: 'video-check', purpose: 'Try the call' }, { name: 'old', purpose: '' }];
    expect(matchChannels(list, '')).toHaveLength(3);
    expect(matchChannels(list, '#VIDEO').map((c) => c.name)).toEqual(['video-check']);
    expect(matchChannels(list, 'call').map((c) => c.name)).toEqual(['video-check']);
    expect(matchChannels(list, 'zzz')).toEqual([]);
    expect(ARCHIVED_PAGE).toBe(20);
  });
});
