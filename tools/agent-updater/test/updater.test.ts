import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs modules
import { compareVersions, newestClaude, newestCodex, newestHermes, satisfies } from '../lib/registry.mjs';
// @ts-expect-error plain .mjs modules
import { dockerfilePins, effectivePins, parsePins, readPins, versionLabel, writePins } from '../lib/pins.mjs';
// @ts-expect-error plain .mjs modules
import { acpAnswer, smokeAgentPod, smokeHermesPod } from '../lib/smoke.mjs';
// @ts-expect-error plain .mjs modules
import { podsReady, runAgent } from '../lib/run.mjs';

// The overnight updater with stand-ins for the network, Docker, git, kubectl and the host programs: what each step decides, and what a failure leaves behind.

const REPO = join(__dirname, '../../..');
type Exec = (cmd: string, args: string[], opts?: { cwd?: string; env?: Record<string, string>; input?: string }) => Promise<{ code: number | null; stdout: string; stderr: string; timedOut: boolean }>;
const ok = (stdout = '') => ({ code: 0, stdout, stderr: '', timedOut: false });
const bad = (stderr = 'boom') => ({ code: 1, stdout: '', stderr, timedOut: false });

describe('versions', () => {
  it('compares versions with or without a v', () => {
    expect(compareVersions('v0.23.6', 'v0.22.6')).toBeGreaterThan(0);
    expect(compareVersions('2.1.9', '2.1.10')).toBeLessThan(0);
    expect(compareVersions('0.174.0', '0.174.0')).toBe(0);
  });

  it('checks the plain ranges an adapter writes, and says "unknown" for others', () => {
    expect(satisfies('0.172.3', '^0.172.0')).toBe(true);
    expect(satisfies('0.173.0', '^0.172.0')).toBe(false);
    expect(satisfies('0.171.9', '^0.172.0')).toBe(false);
    expect(satisfies('1.4.0', '^1.2.0')).toBe(true);
    expect(satisfies('1.2.5', '~1.2.0')).toBe(true);
    expect(satisfies('1.3.0', '~1.2.0')).toBe(false);
    expect(satisfies('1.2.3', '1.2.3')).toBe(true);
    expect(satisfies('1.2.3', '>=1 <2')).toBeNull();
  });
});

describe('the newest releases', () => {
  it('claude: the Claude Code the newest adapter ships', async () => {
    const getJson = async (url: string) =>
      url.includes('claude-agent-acp') ? { version: '0.115.0', dependencies: { '@anthropic-ai/claude-agent-sdk': '0.3.333' } } : { claudeCodeVersion: '2.1.333' };
    expect(await newestClaude(getJson)).toEqual({ label: '2.1.333', pins: { CLAUDE_VERSION: '2.1.333', CLAUDE_ACP_VERSION: '0.115.0' } });
    await expect(newestClaude(async () => ({ version: '1', dependencies: { '@anthropic-ai/claude-agent-sdk': '^0.3.0' } }))).rejects.toThrow(/cannot read/);
    await expect(newestClaude(async (u: string) => (u.includes('acp') ? { version: '1', dependencies: { '@anthropic-ai/claude-agent-sdk': '0.3.1' } } : {}))).rejects.toThrow(/does not say/);
  });

  it('codex: the newest Codex the newest adapter allows', async () => {
    const getJson = async (url: string) =>
      url.includes('codex-acp')
        ? { version: '2.13.0', dependencies: { '@openai/codex': '^0.172.0' } }
        : { versions: { '0.171.0': {}, '0.172.0': {}, '0.172.4': {}, '0.173.0': {}, '0.174.0': {}, '0.175.0-alpha.1': {} } };
    expect(await newestCodex(getJson)).toEqual({ label: '0.172.4', pins: { CODEX_VERSION: '0.172.4', CODEX_ACP_VERSION: '2.13.0' } });
    await expect(newestCodex(async (u: string) => (u.includes('acp') ? { version: '2', dependencies: { '@openai/codex': '>=9' } } : { versions: { '0.1.0': {} } }))).rejects.toThrow(/No Codex release fits/);
  });

  it('hermes: the newest plain version tag, by digest, never a canary or a desktop build', async () => {
    const d = (c: string) => `sha256:${c.repeat(64)}`;
    const page = {
      results: [
        { name: 'canary.20261205T064525Z-v0.23.6', digest: d('a') },
        { name: 'v0.23.6-desktop', digest: d('b') },
        { name: 'v0.22.6', digest: d('c') },
        { name: 'v0.23.6', digest: d('d') },
        { name: 'v0.23.10', digest: d('e') },
        { name: 'v0.24.0', digest: 'not-a-digest' },
      ],
    };
    expect(await newestHermes(async () => page)).toEqual({ label: 'v0.23.10', pins: { HERMES_IMAGE: `nousresearch/hermes-agent:v0.23.10@${d('e')}` } });
    await expect(newestHermes(async () => ({ results: [] }))).rejects.toThrow(/No plain version tag/);
  });
});

describe('the pins file', () => {
  let dir: string;
  beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'pins-')); });
  afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

  it('keeps only known keys with safe values', () => {
    expect(parsePins('CLAUDE_VERSION=2.1.9\nEVIL=1\nCODEX_VERSION=0.1;rm -rf\nHERMES_IMAGE=a/b:v1@sha256:abc\n  \n')).toEqual({ CLAUDE_VERSION: '2.1.9', HERMES_IMAGE: 'a/b:v1@sha256:abc' });
  });

  it('writes in one step and reads back; a missing file is no pins', async () => {
    const file = join(dir, 'a/b/pins.env');
    expect(await readPins(file)).toEqual({});
    await writePins(file, { CODEX_VERSION: '0.174.0', CLAUDE_VERSION: '2.1.340' });
    expect(await readFile(file, 'utf8')).toBe('CLAUDE_VERSION=2.1.340\nCODEX_VERSION=0.174.0\n');
    expect(await readPins(file)).toEqual({ CLAUDE_VERSION: '2.1.340', CODEX_VERSION: '0.174.0' });
  });

  it('reads what the repository\'s Dockerfiles pin, and the file wins', async () => {
    const defaults = await dockerfilePins(REPO);
    expect(defaults.CLAUDE_VERSION).toMatch(/^\d+\.\d+\.\d+$/);
    expect(defaults.CODEX_ACP_VERSION).toMatch(/^\d+\.\d+\.\d+$/);
    expect(defaults.HERMES_IMAGE).toMatch(/^nousresearch\/hermes-agent:v\d+\.\d+\.\d+@sha256:[0-9a-f]{64}$/);
    const file = join(dir, 'pins.env');
    await writePins(file, { CODEX_VERSION: '9.9.9' });
    const eff = await effectivePins(REPO, file);
    expect(eff.CODEX_VERSION).toBe('9.9.9');
    expect(eff.CLAUDE_VERSION).toBe(defaults.CLAUDE_VERSION);
    expect(versionLabel('codex', eff)).toBe('9.9.9');
    expect(versionLabel('hermes', eff)).toBe(/:(v[\d.]+)@/.exec(defaults.HERMES_IMAGE)![1]);
  });

  it('deploy.sh reads only the allowed keys of the file, and gives a pinned Hermes a base image of its own', async () => {
    const script = await readFile(join(REPO, 'tools/devbox/deploy.sh'), 'utf8');
    const from = script.indexOf('PINS_FILE=');
    const to = script.indexOf('\n', script.indexOf('HERMES_BASE="manythreads/hermes:p'));
    const file = join(dir, 'p.env');
    await writeFile(file, 'CLAUDE_VERSION=2.1.340\nEVIL=1\nCODEX_ACP_VERSION=2.13.0;rm\nHERMES_IMAGE=nousresearch/hermes-agent:v0.23.6@sha256:' + 'd'.repeat(64) + '\n');
    const res = spawnSync('bash', ['-c', `set -euo pipefail; MANYTHREADS_AGENT_PINS=${file}; ${script.slice(from, to)}\necho "ARGS=\${AGENT_BUILD_ARGS[*]}"; echo "BASE=$HERMES_BASE"`], { encoding: 'utf8', cwd: REPO });
    expect(res.status).toBe(0);
    expect(res.stdout).toContain('ARGS=--build-arg CLAUDE_VERSION=2.1.340\n');
    expect(res.stdout).toMatch(/BASE=manythreads\/hermes:p[0-9a-f]{10}\n/);
    const none = spawnSync('bash', ['-c', `set -euo pipefail; MANYTHREADS_AGENT_PINS=${join(dir, 'missing')}; ${script.slice(from, to)}\necho "ARGS=\${AGENT_BUILD_ARGS[*]:-}"; echo "BASE=$HERMES_BASE"`], { encoding: 'utf8', cwd: REPO });
    expect(none.stdout).toContain('ARGS=\n');
    expect(none.stdout).toMatch(/BASE=manythreads\/hermes:p[0-9a-f]{10}\n/);
    expect(none.stdout).not.toBe(res.stdout);
  });
});

describe('the smoke test', () => {
  it('reads the answer to the first protocol message', () => {
    expect(acpAnswer('noise\n{"jsonrpc":"2.0","id":1,"result":{"protocolVersion":1}}\n')).toEqual({ protocolVersion: 1 });
    expect(acpAnswer('{"jsonrpc":"2.0","id":1,"error":{"code":-1}}')).toBeNull();
    expect(acpAnswer('')).toBeNull();
  });

  const want = { CLAUDE_VERSION: '2.1.333', CODEX_VERSION: '0.172.4' };
  const podExec = (patch: Partial<Record<string, ReturnType<typeof ok>>> = {}): Exec => async (_cmd, args) => {
    // an adapter runs as `sh -c '... exec <adapter>'`: it is told apart by its name
    const script = args[args.indexOf('-c') + 1] ?? '';
    const entry = script.includes('exec codex-acp') ? 'codex-acp' : script.includes('exec claude-agent-acp') ? 'claude-agent-acp' : (args[args.indexOf('--entrypoint') + 1] ?? '');
    const key = `${entry}`;
    if (patch[key]) return patch[key]!;
    if (entry === 'claude') return ok('2.1.333 (Claude Code)\n');
    if (entry === 'codex') return ok('codex-cli 0.172.4\n');
    if (entry === 'claude-agent-acp' || entry === 'codex-acp') return ok('{"jsonrpc":"2.0","id":1,"result":{"protocolVersion":1}}\n');
    return ok();
  };

  it('passes an image whose programs and adapters answer', async () => {
    expect((await smokeAgentPod({ exec: podExec(), image: 'i', want })).ok).toBe(true);
  });

  it('fails on the wrong version, a silent adapter, or an unloadable bridge, and says which', async () => {
    expect((await smokeAgentPod({ exec: podExec({ claude: ok('2.1.1 (Claude Code)') }), image: 'i', want })).message).toMatch(/says 2\.1\.1, not 2\.1\.333/);
    expect((await smokeAgentPod({ exec: podExec({ codex: ok('codex-cli 0.1.0') }), image: 'i', want })).message).toMatch(/Codex in the new image says/);
    expect((await smokeAgentPod({ exec: podExec({ 'codex-acp': ok('') }), image: 'i', want })).message).toMatch(/codex-acp adapter .* did not answer/);
    expect((await smokeAgentPod({ exec: podExec({ node: bad('SyntaxError') }), image: 'i', want })).message).toMatch(/bridge in the new image does not load/);
  });

  it('hermes: starts, answers health, refuses a call with no key and serves one with it; always removes the container', async () => {
    const calls: string[] = [];
    const exec: Exec = async (cmd, args) => { calls.push(`${cmd} ${args[0]}`); return ok('id'); };
    const good = await smokeHermesPod({ exec, image: 'h', getStatus: async (u: string, k?: string) => (u.endsWith('/health') ? 200 : k ? 200 : 401), sleep: async () => undefined });
    expect(good.ok).toBe(true);
    expect(calls.at(-1)).toBe('docker rm');
    const open = await smokeHermesPod({ exec, image: 'h', getStatus: async (u: string) => (u.endsWith('/health') ? 200 : 200), sleep: async () => undefined });
    expect(open.message).toMatch(/not 401 and 200/);
    const dead = await smokeHermesPod({ exec, image: 'h', getStatus: async () => { throw new Error('refused'); }, sleep: async () => undefined });
    expect(dead.message).toMatch(/never answered its health check/);
    const notStarted = await smokeHermesPod({ exec: async () => bad('no space'), image: 'h', getStatus: async () => 200, sleep: async () => undefined });
    expect(notStarted.message).toMatch(/did not start: no space/);
  });
});

describe('one update of one agent', () => {
  let dir: string;
  let pinsFile: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'run-'));
    pinsFile = join(dir, 'agent-pins.env');
    await mkdir(join(dir, 'repo'), { recursive: true });
  });
  afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

  const claudeJson = async (url: string) =>
    url.includes('claude-agent-acp') ? { version: '0.120.0', dependencies: { '@anthropic-ai/claude-agent-sdk': '0.3.340' } } : { claudeCodeVersion: '2.1.340' };

  interface World { calls: string[]; envs: Array<Record<string, string> | undefined>; deployCalls: number; tree: string; freeGb: string; buildFails: boolean; smokeVersion: string; deploysFail: number[]; pods: 'ready' | 'broken'; hostBefore: string; hostAfter: string; hostFails: boolean }
  const world = (patch: Partial<World> = {}): World => ({ calls: [], envs: [], deployCalls: 0, tree: '', freeGb: '40', buildFails: false, smokeVersion: '2.1.340', deploysFail: [], pods: 'ready', hostBefore: '2.1.335', hostAfter: '2.1.340', hostFails: false, ...patch });

  const deps = (w: World, extra: Record<string, unknown> = {}) => {
    let hostUpdated = false;
    const exec: Exec = async (cmd, args, opts) => {
      w.calls.push(`${cmd} ${args.join(' ')}`.slice(0, 90));
      if (cmd === 'git') return ok(w.tree);
      if (cmd === 'df') return ok(`Avail\n${w.freeGb}G\n`);
      if (cmd === 'flock' && args.includes('--pod-images-only')) {
        w.envs.push(opts?.env);
        if (w.buildFails) return bad('docker build failed: no space left');
        await writeFile(args[args.indexOf('--emit-tags') + 1]!, 'POD_IMAGE hermes-pod 1111111111\nPOD_IMAGE claude-pod 2222222222\n');
        return ok();
      }
      if (cmd === 'flock') {
        w.deployCalls += 1;
        w.envs.push(opts?.env);
        return w.deploysFail.includes(w.deployCalls) ? bad('helm failed') : ok();
      }
      if (cmd === 'kubectl') {
        const bad_ = w.pods === 'broken' && w.deployCalls === 1;
        return ok(JSON.stringify({ items: [{ metadata: { name: 'claude-x' }, status: { phase: 'Running', containerStatuses: [{ ready: !bad_ }] } }] }));
      }
      if (cmd === 'docker' && args[0] === 'run') {
        const script = args[args.indexOf('-c') + 1] ?? '';
        const entry = script.includes('exec codex-acp') ? 'codex-acp' : script.includes('exec claude-agent-acp') ? 'claude-agent-acp' : args[args.indexOf('--entrypoint') + 1];
        if (entry === 'claude') return ok(`${w.smokeVersion} (Claude Code)`);
        if (entry === 'codex') return ok('codex-cli 0.166.0');
        if (entry === 'claude-agent-acp' || entry === 'codex-acp') return ok('{"id":1,"result":{}}');
        return ok();
      }
      if (cmd === 'docker') return ok();
      if (cmd === 'claude') {
        if (args[0] === 'update') { hostUpdated = !w.hostFails; return w.hostFails ? bad('network down') : ok(); }
        return ok(`${hostUpdated ? w.hostAfter : w.hostBefore} (Claude Code)`);
      }
      return bad('not installed');
    };
    return { repoDir: REPO, pinsFile, getJson: claudeJson, exec, getStatus: async () => 200, sleep: async () => undefined, now: (() => { let t = 0; return () => (t += 20_000); })(), siteUrl: 'https://site', ...extra };
  };

  it('a check only looks: newer, or already the newest, and what this machine has', async () => {
    const w = world();
    const newer = await runAgent({ agent: 'claude', checkOnly: true }, deps(w));
    expect(newer).toMatchObject({ result: 'updated', toVersion: '2.1.340', newest: '2.1.340' });
    expect(newer.message).toMatch(/A newer Claude Code is available: .* → 2\.1\.340\. Nothing was changed\. This machine has 2\.1\.335\./);
    expect(w.calls.some((c) => c.startsWith('flock'))).toBe(false);
    const current = await runAgent({ agent: 'claude', checkOnly: true }, deps(w, { getJson: async (u: string) => (u.includes('claude-agent-acp') ? { version: '0.1.0', dependencies: { '@anthropic-ai/claude-agent-sdk': '0.0.1' } } : { claudeCodeVersion: '2.1.1' }) }));
    expect(current.result).toBe('current');
  });

  it('a failed look-up ends the run with nothing changed', async () => {
    const out = await runAgent({ agent: 'claude', checkOnly: false }, deps(world(), { getJson: async () => { throw new Error('registry.npmjs.org answered 503'); } }));
    expect(out).toMatchObject({ result: 'failed', toVersion: null });
    expect(out.message).toMatch(/Could not look up the newest Claude Code: registry\.npmjs\.org answered 503/);
  });

  it('waits, and asks to be tried again, for a working tree with changes or a nearly full disk', async () => {
    const dirty = await runAgent({ agent: 'claude', checkOnly: false }, deps(world({ tree: ' M a.ts\n' })));
    expect(dirty).toMatchObject({ result: 'held', retry: true });
    expect(dirty.message).toMatch(/uncommitted changes/);
    const full = await runAgent({ agent: 'claude', checkOnly: false }, deps(world({ freeGb: '9' })));
    expect(full.message).toMatch(/only 9 GB free/);
    expect(full).toMatchObject({ result: 'held', retry: true });
    expect(full.message).toMatch(/only 9 GB free on the disk, and the new images need 10/);
  });

  it('a build that fails changes nothing: no pins file, no deploy', async () => {
    const w = world({ buildFails: true });
    const out = await runAgent({ agent: 'claude', checkOnly: false }, deps(w));
    expect(out.result).toBe('failed');
    expect(out.message).toMatch(/did not build \(docker build failed: no space left\)\. The pods keep/);
    expect(w.deployCalls).toBe(0);
    expect(await readPins(pinsFile)).toEqual({});
  });

  it('an image that fails its test is never rolled out', async () => {
    const w = world({ smokeVersion: '2.1.1' });
    const out = await runAgent({ agent: 'claude', checkOnly: false }, deps(w));
    expect(out.result).toBe('failed');
    expect(out.message).toMatch(/says 2\.1\.1, not 2\.1\.340\. The pods keep/);
    expect(w.deployCalls).toBe(0);
    expect(await readPins(pinsFile)).toEqual({});
  });

  it('a test-only run stops after the test: nothing deployed, nothing written, the candidate images removed, this machine untouched', async () => {
    const w = world();
    const out = await runAgent({ agent: 'claude', checkOnly: false, testOnly: true }, deps(w));
    expect(out.result).toBe('current');
    expect(out.message).toMatch(/Test only, nothing rolled out: Claude Code 2\.1\.340 built and passed/);
    expect(w.deployCalls).toBe(0);
    expect(await readPins(pinsFile)).toEqual({});
    expect(w.calls.filter((c) => c.startsWith('docker rmi'))).toHaveLength(2);
    expect(w.calls.some((c) => c.startsWith('claude update'))).toBe(false);
  });

  it('a failed test removes the candidate images too', async () => {
    const w = world({ smokeVersion: '2.1.1' });
    await runAgent({ agent: 'claude', checkOnly: false }, deps(w));
    expect(w.calls.filter((c) => c.startsWith('docker rmi'))).toHaveLength(2);
  });

  it('a good update writes only the pins that differ from the Dockerfiles, deploys once, and updates this machine too', async () => {
    const w = world();
    const out = await runAgent({ agent: 'claude', checkOnly: false }, deps(w));
    expect(out).toMatchObject({ result: 'updated', toVersion: '2.1.340', newest: '2.1.340' });
    expect(out.message).toMatch(/went from .* to 2\.1\.340\. .*This machine's copy went from 2\.1\.335 to 2\.1\.340\./);
    expect(w.deployCalls).toBe(1);
    expect(await readPins(pinsFile)).toEqual({ CLAUDE_VERSION: '2.1.340', CLAUDE_ACP_VERSION: '0.120.0' });
    // the candidate was built from a pins file of its own, the deploy from the real one
    expect(w.envs[0]?.['MANYTHREADS_AGENT_PINS']).not.toBe(pinsFile);
    expect(w.envs[1]?.['MANYTHREADS_AGENT_PINS']).toBe(pinsFile);
  });

  it('a rollout whose pods do not come back is undone: the old pins are back and the deploy runs again', async () => {
    await writePins(pinsFile, { CODEX_VERSION: '0.166.0' });
    const w = world({ pods: 'broken' });
    const out = await runAgent({ agent: 'claude', checkOnly: false }, deps(w));
    expect(out.result).toBe('failed');
    expect(out.message).toMatch(/Rolled back: the pods run .* again\./);
    expect(w.deployCalls).toBe(2);
    expect(await readPins(pinsFile)).toEqual({ CODEX_VERSION: '0.166.0' });
  });

  it('a rollout with no pins file before it removes the file again', async () => {
    const w = world({ deploysFail: [1] });
    const out = await runAgent({ agent: 'claude', checkOnly: false }, deps(w));
    expect(out.result).toBe('failed');
    expect(out.message).toMatch(/the deploy stopped \(helm failed\)/);
    expect(await readPins(pinsFile)).toEqual({});
    await expect(readFile(pinsFile, 'utf8')).rejects.toThrow();
  });

  it('this machine\'s own update failing does not undo the pods, and the message says so', async () => {
    const out = await runAgent({ agent: 'claude', checkOnly: false }, deps(world({ hostFails: true })));
    expect(out.result).toBe('updated');
    expect(out.message).toMatch(/Updating this machine's copy failed \(network down\); it still runs 2\.1\.335\./);
  });

  it('already the newest in the pods still updates this machine', async () => {
    const w = world();
    await writePins(pinsFile, { CLAUDE_VERSION: '2.1.340', CLAUDE_ACP_VERSION: '0.120.0' });
    const out = await runAgent({ agent: 'claude', checkOnly: false }, deps(w));
    expect(out.result).toBe('current');
    expect(out.message).toMatch(/in the pods is the newest release\. This machine's copy went from 2\.1\.335 to 2\.1\.340\./);
    expect(w.deployCalls).toBe(0);
  });
});

describe('the pods\' health', () => {
  const pod = (name: string, phase: string, ready: boolean[]) => ({ metadata: { name }, status: { phase, containerStatuses: ready.map((r) => ({ ready: r })) } });
  it('is ready when every pod that is not finished is running with all containers ready', () => {
    expect(podsReady({ items: [pod('a', 'Running', [true, true]), pod('job', 'Succeeded', [false])] }).ready).toBe(true);
    expect(podsReady({ items: [pod('a', 'Running', [true, false])] })).toEqual({ ready: false, why: 'a is not ready' });
    expect(podsReady({ items: [pod('b', 'Pending', [])] }).ready).toBe(false);
    expect(podsReady({ items: [] }).ready).toBe(false);
  });
});
