import { spawn } from 'node:child_process';

// Runs a program and returns what it printed. Never throws for a failing program: the caller reads `code`. The output is kept as a tail, so a build that prints a megabyte
// costs a few kilobytes.

const KEEP = 16_000;
const tail = (text) => (text.length > KEEP ? text.slice(-KEEP) : text);

/** @returns {Promise<{ code: number | null, stdout: string, stderr: string, timedOut: boolean }>} */
export function exec(cmd, args, { cwd, env, timeoutMs = 120_000, input, until } = {}) {
  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    const child = spawn(cmd, args, { cwd, env: { ...process.env, ...env }, stdio: ['pipe', 'pipe', 'pipe'] });
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGTERM');
      setTimeout(() => child.kill('SIGKILL'), 5000).unref();
    }, timeoutMs);
    child.stdout.on('data', (d) => {
      stdout = tail(stdout + d);
      // a program that answers and then waits for more input is stopped once it has answered
      if (until && until(stdout)) child.kill('SIGTERM');
    });
    child.stderr.on('data', (d) => { stderr = tail(stderr + d); });
    child.on('error', (err) => {
      clearTimeout(timer);
      resolve({ code: null, stdout, stderr: `${stderr}${err.message}`, timedOut });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr, timedOut });
    });
    child.stdin.on('error', () => undefined);
    // with `until` the input stays open: some programs stop at the end of their input before they have answered
    if (until) child.stdin.write(input ?? '');
    else child.stdin.end(input ?? '');
  });
}

/** The last non-empty line of some output, without control characters, cut to `max` characters: a sentence fit for a status message. */
export function lastLine(text, max = 160) {
  const lines = String(text).split('\n').map((l) => Array.from(l, (ch) => (ch.charCodeAt(0) < 32 || ch.charCodeAt(0) === 127 ? ' ' : ch)).join('').trim()).filter((l) => l !== '');
  const line = lines[lines.length - 1] ?? '';
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}
