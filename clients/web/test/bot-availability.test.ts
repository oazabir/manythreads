import { describe, expect, it } from 'vitest';
import type { BotSummary, HermesConnection, TeamBotRunner } from '@manythreads/shared';
import { botAvailability, runnerAvailability } from '../src/screens/bots/availability';

type B = Pick<BotSummary, 'status' | 'runtime' | 'placement'>;
const bot = (over: Partial<B> = {}): B => ({ status: 'active', runtime: 'hermes', placement: null, ...over });
const onGateway = (connection: string): B => bot({ placement: { gateway: { connection } } as B['placement'] });
const conn = (name: string, status: HermesConnection['status']) => ({ name, status }) as HermesConnection;

describe('what the roster says about a bot', () => {
  it('keeps the failed and switched-off states', () => {
    expect(botAvailability(bot({ status: 'invalid' }), null)).toMatchObject({ tone: 'bad', label: 'needs a fix' });
    expect(botAvailability(bot({ status: 'disabled' }), null)).toMatchObject({ tone: 'off', label: 'off' });
  });
  it('calls a rules bot ready, since it runs inside the server', () => {
    expect(botAvailability(bot({ runtime: 'rules' }), null)).toMatchObject({ tone: 'ready', label: 'ready' });
  });
  it('never says ready for a Hermes bot it cannot check', () => {
    const noPlacement = botAvailability(bot(), []);
    expect(noPlacement).toMatchObject({ tone: 'unchecked', label: 'active' });
    expect(noPlacement.hint).toMatch(/not known here/);
    expect(botAvailability(bot({ placement: { runner: 'build-01' } as B['placement'] }), []).hint).toMatch(/runner/);
    expect(botAvailability(onGateway('managed'), null)).toMatchObject({ tone: 'unchecked', label: 'active' });
  });
  it('follows the connection the bot is placed on', () => {
    expect(botAvailability(onGateway('managed'), [])).toMatchObject({ tone: 'warn', label: 'agent not set up' });
    expect(botAvailability(onGateway('managed'), [conn('other', 'ok')])).toMatchObject({ tone: 'warn' });
    expect(botAvailability(onGateway('managed'), [conn('managed', 'ok')])).toMatchObject({ tone: 'ready', label: 'ready' });
    expect(botAvailability(onGateway('managed'), [conn('managed', 'error')])).toMatchObject({ tone: 'bad', label: 'agent not working' });
    expect(botAvailability(onGateway('managed'), [conn('managed', 'unknown')])).toMatchObject({ tone: 'unchecked', label: 'active' });
  });
});

describe('a bot on a runner says what the runner can do now (P42-06)', () => {
  const runner = (name: string, status: TeamBotRunner['status'], isDefault = false): TeamBotRunner => ({ name, label: `Runner ${name}`, kind: 'hermes_pod', status, isDefault, ownerName: null, planLabel: null, sharedWith: 1 });
  const onRunner = (name?: string): B => bot({ placement: (name === undefined ? null : { runs_on: name }) as B['placement'] });

  it('names the four states in words: Ready, Getting ready, Needs an admin, Off', () => {
    const rs = [runner('a', 'ready'), runner('b', 'starting'), runner('c', 'needs_sign_in'), runner('d', 'off'), runner('e', 'moving'), runner('f', 'not_set_up'), runner('g', 'paused')];
    expect(botAvailability(onRunner('a'), null, rs)).toMatchObject({ tone: 'ready', label: 'ready' });
    expect(botAvailability(onRunner('b'), null, rs)).toMatchObject({ label: 'getting ready' });
    expect(botAvailability(onRunner('e'), null, rs)).toMatchObject({ label: 'getting ready' });
    expect(botAvailability(onRunner('c'), null, rs)).toMatchObject({ tone: 'warn', label: 'needs an admin' });
    expect(botAvailability(onRunner('f'), null, rs)).toMatchObject({ label: 'needs an admin' });
    expect(botAvailability(onRunner('d'), null, rs)).toMatchObject({ tone: 'off', label: 'off' });
    expect(botAvailability(onRunner('g'), null, rs)).toMatchObject({ tone: 'off' });
  });

  it('gives the reason, never an address, and never says "on the server itself"', () => {
    const rs = [runner('c', 'waiting_for_sign_in')];
    const a = botAvailability(onRunner('c'), null, rs);
    expect(a.hint).toContain('needs a sign-in');
    for (const x of [a, botAvailability(onRunner('c'), null, null), botAvailability(onRunner(), null, null)]) expect(x.hint).not.toContain('server itself');
  });

  it('a bot with no runner named is judged by the default runner', () => {
    expect(botAvailability(onRunner(), null, [runner('a', 'starting', true), runner('b', 'ready')])).toMatchObject({ label: 'getting ready' });
    expect(botAvailability(onRunner(), null, [runner('b', 'ready')])).toMatchObject({ label: 'active' });
  });

  it('a runner the team does not have needs an admin; an unknown list keeps the older words', () => {
    expect(runnerAvailability('gone', [runner('a', 'ready')])).toMatchObject({ label: 'needs an admin' });
    expect(runnerAvailability('a', null)).toBeNull();
  });
});
