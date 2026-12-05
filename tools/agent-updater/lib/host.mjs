import { lastLine } from './shell.mjs';

// The agent programs installed on the machine the updater runs on (the host agents: the Claude Code and Codex a person or a runner starts here, and the Hermes gateway of
// "mode A"). Each updates itself with its own command; the updater only runs it and reads the version before and after.

const SPEC = {
  claude: { bin: 'claude', version: ['--version'], read: (out) => /^(\d+\.\d+\.\d+)/.exec(out.trim())?.[1] ?? null, update: ['update'], timeoutMs: 10 * 60_000 },
  codex: { bin: 'codex', version: ['--version'], read: (out) => /(\d+\.\d+\.\d+)/.exec(out)?.[1] ?? null, update: ['update'], timeoutMs: 10 * 60_000 },
  hermes: { bin: 'hermes', version: ['--version'], read: (out) => /v(\d+\.\d+\.\d+)/.exec(out)?.[1] ?? null, update: ['update', '--yes'], timeoutMs: 20 * 60_000 },
};

/** The version installed here, or null when the program is not installed. */
export async function hostVersion(agent, exec) {
  const s = SPEC[agent];
  const res = await exec(s.bin, s.version, { timeoutMs: 30_000 });
  return res.code === 0 ? s.read(res.stdout) : null;
}

/** Runs the program's own update. Never throws: the answer says what happened, in a sentence. */
export async function updateHost(agent, exec) {
  const s = SPEC[agent];
  const before = await hostVersion(agent, exec);
  if (before === null) return { before: null, after: null, ok: true, note: '' };
  const res = await exec(s.bin, s.update, { timeoutMs: s.timeoutMs });
  const after = (await hostVersion(agent, exec)) ?? before;
  if (res.code !== 0) return { before, after, ok: false, note: `Updating this machine's copy failed (${lastLine(res.stderr || res.stdout, 100) || `exit ${res.code}`}); it still runs ${after}.` };
  return { before, after, ok: true, note: after === before ? `This machine's copy is already ${after}.` : `This machine's copy went from ${before} to ${after}.` };
}
