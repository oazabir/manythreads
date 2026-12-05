import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

// The agent pins (tools/devbox/deploy.sh reads them): which versions of Claude Code, Codex and Hermes the pod images are built with. The file holds only what differs from
// the Dockerfiles, but the updater always writes the whole effective set, so one agent's update never changes another's image tag.

export const PIN_KEYS = ['CLAUDE_VERSION', 'CLAUDE_ACP_VERSION', 'CODEX_VERSION', 'CODEX_ACP_VERSION', 'HERMES_IMAGE'];
const VALUE = /^[A-Za-z0-9@:._/+-]+$/;

export function parsePins(text) {
  const pins = {};
  for (const line of String(text).split('\n')) {
    const m = /^([A-Z_]+)=(\S+)$/.exec(line.trim());
    if (m && PIN_KEYS.includes(m[1]) && VALUE.test(m[2])) pins[m[1]] = m[2];
  }
  return pins;
}

export async function readPins(file) {
  try {
    return parsePins(await readFile(file, 'utf8'));
  } catch (err) {
    if (err && err.code === 'ENOENT') return {};
    throw err;
  }
}

/** Writes the file in one step (a temporary file, then a rename), so a deploy that reads it never sees half of it. */
export async function writePins(file, pins) {
  const body = PIN_KEYS.filter((k) => pins[k] !== undefined).map((k) => `${k}=${pins[k]}`).join('\n');
  await mkdir(dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile(tmp, `${body}\n`, 'utf8');
  await rename(tmp, file);
}

const argOf = (dockerfile, name) => new RegExp(`^ARG ${name}=(\\S+)`, 'm').exec(dockerfile)?.[1];

/** What the Dockerfiles pin now (the repository's own choice). */
export async function dockerfilePins(repoDir) {
  const pod = await readFile(join(repoDir, 'deploy/images/agent-pod/Dockerfile'), 'utf8');
  const hermes = await readFile(join(repoDir, 'deploy/docker/hermes.Dockerfile'), 'utf8');
  const pins = {};
  for (const k of ['CLAUDE_VERSION', 'CLAUDE_ACP_VERSION', 'CODEX_VERSION', 'CODEX_ACP_VERSION']) {
    const v = argOf(pod, k);
    if (v) pins[k] = v;
  }
  const h = argOf(hermes, 'HERMES_IMAGE');
  if (h) pins.HERMES_IMAGE = h;
  return pins;
}

/** The pins in force: the file wins over the Dockerfiles. */
export async function effectivePins(repoDir, pinsFile) {
  return { ...(await dockerfilePins(repoDir)), ...(await readPins(pinsFile)) };
}

/** The version a person reads for an agent, from the pins. */
export function versionLabel(agent, pins) {
  if (agent === 'claude') return pins.CLAUDE_VERSION ?? null;
  if (agent === 'codex') return pins.CODEX_VERSION ?? null;
  return /^[^:]+:(v?[0-9][^@]*)(@|$)/.exec(pins.HERMES_IMAGE ?? '')?.[1] ?? null;
}
