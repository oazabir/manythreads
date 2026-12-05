#!/usr/bin/env node
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { apiClient } from './lib/api.mjs';
import { currentVersions, runAgent } from './lib/run.mjs';
import { fetchJson, NEWEST } from './lib/registry.mjs';
import { exec } from './lib/shell.mjs';
import { httpStatus } from './lib/smoke.mjs';
import { effectivePins, versionLabel } from './lib/pins.mjs';

// The overnight updater (PLAN P44-02; docs/plugins/agent-updates.md). It runs on the machine that builds the images, every ten minutes (a systemd timer, install.sh):
//   once    asks the site whether an update is due, does it, reports.
//   try     builds the candidate image of each agent and runs its test, rolling nothing out.
//   check   looks up the newest releases and prints them next to what runs now; changes nothing and needs no site or key.
// A run that has to wait (the working tree is not clean, the disk is full) stays on the updater's list and is tried again at the next check, up to three hours.

const RETRY_MS = 3 * 60 * 60_000;

function options(argv) {
  const o = { cmd: argv[0], site: process.env['MANYTHREADS_URL'] ?? '', keyFile: '/etc/manythreads/agent-updater.key', repo: process.cwd(), state: '/var/lib/manythreads/agent-updater', pins: '/var/lib/manythreads/agent-pins.env', agents: [] };
  for (let i = 1; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--site') o.site = argv[++i];
    else if (a === '--key-file') o.keyFile = argv[++i];
    else if (a === '--repo') o.repo = resolve(argv[++i]);
    else if (a === '--state-dir') o.state = argv[++i];
    else if (a === '--pins-file') o.pins = argv[++i];
    else if (['claude', 'codex', 'hermes'].includes(a)) o.agents.push(a);
    else throw new Error(`unknown argument ${a}`);
  }
  return o;
}

const log = (msg) => console.log(`${new Date().toISOString()} ${msg}`);

async function readState(file) {
  try {
    const s = JSON.parse(await readFile(file, 'utf8'));
    return { pending: Array.isArray(s.pending) ? s.pending : [] };
  } catch {
    return { pending: [] };
  }
}

async function writeState(file, state) {
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile(tmp, JSON.stringify(state), 'utf8');
  await rename(tmp, file);
}

async function main() {
  const o = options(process.argv.slice(2));
  const getJson = fetchJson();
  if (o.cmd === 'check') {
    const pins = await effectivePins(o.repo, o.pins);
    for (const agent of o.agents.length > 0 ? o.agents : ['claude', 'codex', 'hermes']) {
      const found = await NEWEST[agent](getJson).catch((err) => ({ label: `lookup failed: ${err.message}` }));
      log(`${agent}: pods ${versionLabel(agent, pins) ?? 'unknown'}, newest ${found.label}`);
    }
    return;
  }
  if (o.cmd === 'try') {
    // builds the candidate image of each agent and runs its test, rolls nothing out (what a person runs before switching an update on)
    const deps = { exec, getJson, getStatus: httpStatus, sleep: (ms) => new Promise((r) => setTimeout(r, ms)), now: () => Date.now(), repoDir: o.repo, pinsFile: o.pins, siteUrl: o.site };
    for (const agent of o.agents.length > 0 ? o.agents : ['claude', 'codex', 'hermes']) {
      const out = await runAgent({ agent, checkOnly: false, testOnly: true }, deps);
      log(`${agent}: ${out.result}: ${out.message}`);
    }
    return;
  }
  if (o.cmd !== 'once') throw new Error('say what to do: once, check or try');
  if (!o.site) throw new Error('--site (or MANYTHREADS_URL) is needed');
  const key = (await readFile(o.keyFile, 'utf8')).trim();
  const api = apiClient({ site: o.site, key });
  await mkdir(o.state, { recursive: true });
  const stateFile = join(o.state, 'pending.json');
  const state = await readState(stateFile);
  const deps = { exec, getJson, getStatus: httpStatus, sleep: (ms) => new Promise((r) => setTimeout(r, ms)), now: () => Date.now(), repoDir: o.repo, pinsFile: o.pins, siteUrl: o.site };

  const versions = await currentVersions(deps);
  const claimed = await api.claim(versions);
  for (const r of claimed.runs) if (!state.pending.some((p) => p.runId === r.runId)) state.pending.push({ ...r, since: Date.now() });
  if (state.pending.length === 0) return;

  const keep = [];
  for (const run of state.pending) {
    log(`${run.agent}: ${run.checkOnly ? 'checking' : 'updating'}`);
    await api.report({ runId: run.runId, state: 'running' }).catch(() => undefined);
    let out;
    try {
      out = await runAgent(run, deps);
    } catch (err) {
      out = { result: 'failed', fromVersion: null, toVersion: null, newest: null, message: `The updater stopped on an error: ${err instanceof Error ? err.message : 'unknown'}`.slice(0, 400) };
    }
    if (out.retry && Date.now() - run.since < RETRY_MS) {
      keep.push(run);
      await api.report({ runId: run.runId, state: 'running', message: out.message }).catch(() => undefined);
      log(`${run.agent}: ${out.message}`);
      continue;
    }
    const rest = out;
    await api.report({ runId: run.runId, state: 'done', result: rest.result, fromVersion: rest.fromVersion, toVersion: rest.toVersion, newest: rest.newest, message: rest.message, versions: await currentVersions(deps) });
    log(`${run.agent}: ${rest.result}: ${rest.message}`);
  }
  await writeState(stateFile, { pending: keep });
}

main().catch((err) => {
  console.error(`${new Date().toISOString()} ${err instanceof Error ? err.message : err}`);
  process.exit(1);
});
