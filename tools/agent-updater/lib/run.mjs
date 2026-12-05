import { mkdtemp, readFile, rm, writeFile, rename } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { hostVersion, updateHost } from './host.mjs';
import { dockerfilePins, effectivePins, versionLabel, writePins } from './pins.mjs';
import { NEWEST, compareVersions } from './registry.mjs';
import { smokeAgentPod, smokeHermesPod } from './smoke.mjs';
import { lastLine } from './shell.mjs';

// One update of one agent program, from "is there a newer release" to "the pods run it". The steps, in order, and what each one does when it fails:
//   look up     the newest release; a failed lookup ends the run (nothing changed).
//   guards      a clean working tree (so no half-written work is deployed) and room on the disk; otherwise the run waits and is tried again at the next check.
//   candidate   builds the new pod images in Docker only (deploy.sh --pod-images-only); a failed build ends the run (nothing changed).
//   test        the candidate must pass the smoke test; a failure ends the run and the old pods keep running.
//   roll out    the pins file is written and the normal deploy imports the images and rolls the pods.
//   check       every pod comes back ready and the site answers; if not, the old pins are restored and deployed again ("rolled back").
// Whatever the pods did, this machine's own copy is then updated with the program's own command.

export const LOCK = '/tmp/manythreads-test.lock';
const NAMES = { claude: 'Claude Code', codex: 'Codex', hermes: 'Hermes' };
const MIN_FREE_GB = 10;
/** Below this much free space the build cache is cleared before a candidate is built (a build and the deploy after it may add several GB). */
const ROOM_GB = 20;
const clip = (text, max = 400) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

/** What `kubectl get pods -o json` shows, as "are all of them ready". */
export function podsReady(json) {
  const pods = (json.items ?? []).filter((p) => p.status?.phase !== 'Succeeded');
  if (pods.length === 0) return { ready: false, why: 'no pods yet' };
  const bad = pods.filter((p) => p.status?.phase !== 'Running' || !(p.status?.containerStatuses ?? []).every((c) => c.ready));
  return bad.length === 0 ? { ready: true, why: '' } : { ready: false, why: `${bad[0].metadata?.name ?? 'a pod'} is not ready` };
}

export async function currentVersions({ exec, repoDir, pinsFile }) {
  const pins = await effectivePins(repoDir, pinsFile);
  const host = {};
  for (const a of ['claude', 'codex', 'hermes']) host[a] = await hostVersion(a, exec);
  return {
    pods: { claude: versionLabel('claude', pins), codex: versionLabel('codex', pins), hermes: versionLabel('hermes', pins) },
    host,
  };
}

/**
 * @param {{ agent: 'claude'|'codex'|'hermes', checkOnly: boolean, testOnly?: boolean }} job  `testOnly` goes as far as the test of the candidate image and stops: nothing is rolled out
 * @param {object} d  the parts the run needs; the tests pass stand-ins for each
 * @returns {Promise<{ result: 'updated'|'current'|'failed'|'held', fromVersion: string|null, toVersion: string|null, newest: string|null, message: string, retry?: true }>}
 */
export async function runAgent(job, d) {
  const name = NAMES[job.agent];
  const before = await effectivePins(d.repoDir, d.pinsFile);
  const from = versionLabel(job.agent, before);
  let found;
  try {
    found = await NEWEST[job.agent](d.getJson);
  } catch (err) {
    return { result: 'failed', fromVersion: from, toVersion: null, newest: null, message: clip(`Could not look up the newest ${name}: ${err instanceof Error ? err.message : 'failed'}`) };
  }
  const to = found.label;
  const newer = from === null || compareVersions(to, from) > 0;

  if (job.checkOnly) {
    const host = await hostVersion(job.agent, d.exec);
    const hostNote = host === null ? '' : ` This machine has ${host}.`;
    return newer
      ? { result: 'updated', fromVersion: from, toVersion: to, newest: to, message: clip(`A newer ${name} is available: ${from ?? 'unknown'} → ${to}. Nothing was changed.${hostNote}`) }
      : { result: 'current', fromVersion: from, toVersion: to, newest: to, message: clip(`${name} ${from} is the newest release.${hostNote}`) };
  }

  let outcome;
  if (newer) {
    outcome = await updatePods(job.agent, name, before, found, from, to, d, job.testOnly === true);
    if (outcome.retry) return outcome;
  } else {
    outcome = { result: 'current', fromVersion: from, toVersion: to, newest: to, message: `${name} ${from} in the pods is the newest release.` };
  }
  if (job.testOnly) return outcome;
  const host = await updateHost(job.agent, d.exec);
  const note = host.note ? ` ${host.note}` : '';
  return { ...outcome, message: clip(`${outcome.message}${note}`) };
}

async function updatePods(agent, name, before, found, from, to, d, testOnly) {
  const fail = (message, extra = {}) => ({ result: 'failed', fromVersion: from, toVersion: to, newest: to, message: clip(message), ...extra });
  const held = (message) => ({ result: 'held', fromVersion: from, toVersion: to, newest: to, message: clip(message), retry: true });

  // guards
  const tree = await d.exec('git', ['status', '--porcelain', '--untracked-files=no'], { cwd: d.repoDir, timeoutMs: 30_000 });
  if (tree.code !== 0) return fail(`The repository at ${d.repoDir} could not be read: ${lastLine(tree.stderr)}.`);
  if (tree.stdout.trim() !== '') return held('Waiting: the working tree has uncommitted changes, and an update would deploy them.');
  const freeGbNow = async () => Number((await d.exec('df', ['-BG', '--output=avail', '/'], { timeoutMs: 30_000 })).stdout.replace(/[^0-9\n]/g, '').trim().split('\n').pop() ?? '0');
  let freeGb = await freeGbNow();
  // The build cache is only a convenience (a build without it takes minutes longer): give it up before giving up the update.
  if (freeGb < ROOM_GB) {
    await d.exec('docker', ['builder', 'prune', '-af'], { timeoutMs: 600_000 });
    freeGb = await freeGbNow();
  }
  if (!(freeGb >= MIN_FREE_GB)) return held(`Waiting: only ${freeGb} GB free on the disk, and the new images need ${MIN_FREE_GB}.`);

  const dir = await mkdtemp(join(tmpdir(), 'agent-updater-'));
  const tagsFile = join(dir, 'tags');
  const candidate = { ...before, ...found.pins };
  // The file holds only what differs from the Dockerfiles, so an update of one agent never changes the image tag of another (a pod would restart for nothing).
  const defaults = await dockerfilePins(d.repoDir);
  const toWrite = Object.fromEntries(Object.entries(candidate).filter(([k, v]) => defaults[k] !== v));
  const candidateFile = join(dir, 'pins.env');
  let builtImages = {};
  let rolledOut = false;
  try {
    await writePins(candidateFile, toWrite);
    // candidate images, in Docker only
    const build = await d.exec('flock', ['-w', '3600', LOCK, 'bash', 'tools/devbox/deploy.sh', '--pod-images-only', '--emit-tags', tagsFile], {
      cwd: d.repoDir,
      env: { MANYTHREADS_AGENT_PINS: candidateFile },
      timeoutMs: 75 * 60_000,
    });
    if (build.code !== 0) return fail(`The new ${name} image did not build (${build.timedOut ? 'timed out' : lastLine(build.stderr || build.stdout)}). The pods keep ${from}.`);
    const images = builtImages = Object.fromEntries((await readFile(tagsFile, 'utf8').catch(() => '')).split('\n').map((l) => /^POD_IMAGE (\S+) ([0-9a-f]{10})$/.exec(l)).filter(Boolean).map((m) => [m[1], `manythreads/${m[1]}:${m[2]}`]));

    // test
    let smoke;
    if (agent === 'hermes') {
      if (!images['hermes-pod']) return held('Waiting: this installation has no Hermes pod image to update.');
      smoke = await smokeHermesPod({ exec: d.exec, image: images['hermes-pod'], getStatus: d.getStatus, sleep: d.sleep });
    } else {
      if (!images['claude-pod']) return held(`Waiting: the pods run the stand-in image, so there is no ${name} to update.`);
      smoke = await smokeAgentPod({ exec: d.exec, image: images['claude-pod'], want: candidate });
    }
    if (!smoke.ok) return fail(`${smoke.message} The pods keep ${from}.`);
    if (testOnly) return { result: 'current', fromVersion: from, toVersion: to, newest: to, message: `Test only, nothing rolled out: ${name} ${to} built and passed. ${smoke.message}` };

    // roll out
    const hadFile = (await readFile(d.pinsFile, 'utf8').catch(() => null));
    await writePins(d.pinsFile, toWrite);
    const deploy = await d.exec('flock', ['-w', '3600', LOCK, 'bash', 'tools/devbox/deploy.sh'], { cwd: d.repoDir, env: { MANYTHREADS_AGENT_PINS: d.pinsFile }, timeoutMs: 75 * 60_000 });
    const verdict = deploy.code === 0 ? await podsAndSiteOk(d) : { ok: false, why: `the deploy stopped (${deploy.timedOut ? 'timed out' : lastLine(deploy.stderr || deploy.stdout)})` };
    rolledOut = true;
    if (verdict.ok) return { result: 'updated', fromVersion: from, toVersion: to, newest: to, message: `${name} in the pods went from ${from ?? 'unknown'} to ${to}. ${smoke.message}` };

    // the old pins again, and the deploy again
    if (hadFile === null) await rm(d.pinsFile, { force: true });
    else await writeRaw(d.pinsFile, hadFile);
    const back = await d.exec('flock', ['-w', '3600', LOCK, 'bash', 'tools/devbox/deploy.sh'], { cwd: d.repoDir, env: { MANYTHREADS_AGENT_PINS: d.pinsFile }, timeoutMs: 75 * 60_000 });
    const restored = back.code === 0 ? await podsAndSiteOk(d) : { ok: false, why: 'the second deploy stopped too' };
    return fail(`After the update ${verdict.why}. ${restored.ok ? `Rolled back: the pods run ${from} again.` : `Going back to ${from} also failed (${restored.why}); look at the pods now.`}`);
  } finally {
    await rm(dir, { recursive: true, force: true });
    // An image that was built but not rolled out is only weight; a rolled-out one is the deploy's to keep (it prunes the old ones itself).
    if (!rolledOut) for (const image of Object.values(builtImages)) await d.exec('docker', ['rmi', image], { timeoutMs: 120_000 });
  }
}

async function writeRaw(file, text) {
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile(tmp, text, 'utf8');
  await rename(tmp, file);
}

/** Every bot pod is ready and the site answers, within ten minutes. */
async function podsAndSiteOk(d) {
  const deadline = d.now() + 10 * 60_000;
  let why = 'the pods did not come back';
  while (d.now() < deadline) {
    const pods = await d.exec('kubectl', ['-n', 'manythreads-bots', 'get', 'pods', '-o', 'json'], { timeoutMs: 60_000 });
    if (pods.code === 0) {
      let json = { items: [] };
      try {
        json = JSON.parse(pods.stdout);
      } catch {
        // wait and look again
      }
      const state = podsReady(json);
      if (state.ready) {
        const site = await d.getStatus(`${d.siteUrl}/healthz`).catch(() => 0);
        if (site === 200) return { ok: true, why: '' };
        why = `the site answered ${site || 'nothing'}`;
      } else {
        why = state.why;
      }
    } else {
      why = 'the pods could not be listed';
    }
    await d.sleep(15_000);
  }
  return { ok: false, why: `${why} within ten minutes` };
}

