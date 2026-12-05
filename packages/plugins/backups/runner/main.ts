#!/usr/bin/env tsx
// The backup job's own program (PLAN P45-02). The chart's CronJob `manythreads-backup` starts a pod every five minutes (deploy/helm/manythreads/templates/backup.yaml) with three steps:
//
//   claim   (init container)  asks the server whether a backup is due; if so writes /work/run.env (what the dump step needs) and /work/run.json (all of it, the bucket's secret key
//                             included, mode 600). Nothing due: writes /work/none and the other steps do nothing.
//   dump    (init container)  files/backup-run.sh: runs files/backup.sh with that environment and writes /work/dump.result. Always ends well: its answer is the file.
//   finish  (container)       reads /work/dump.result; for an S3 destination copies the backup into the bucket, checks it arrived, keeps the newest `retention` there and removes the
//                             local copy; then tells the server how it went. A step that throws is reported as a failed run, never left silent.
//
// Two more commands are for people: `list` and `fetch` read the bucket named by MANYTHREADS_S3_* (see docs/deploy/backup.md, "Restore from S3-compatible storage").
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createClient, describeError, downloadSet, listSets, pruneSets, SET_NAME, uploadSet, type S3Target } from '../src/s3.ts';

const WORK = process.env['BACKUP_WORK_DIR'] ?? '/work';
const BACKUPS = process.env['BACKUP_DIR'] ?? '/backups';
const URL_ = (process.env['MANYTHREADS_BACKUP_URL'] ?? '').replace(/\/+$/, '');
const TOKEN = process.env['MANYTHREADS_BACKUP_TOKEN'] ?? '';

const log = (m: string): void => console.log(`${new Date().toISOString().slice(11, 19)} backup-job: ${m}`);
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

interface Assignment {
  runId: string;
  retention: number;
  destination: 'pvc' | 's3';
  s3: (S3Target & { secretAccessKey: string }) | null;
}

/** A new pod's first seconds: the cluster's network rules for it are not in place yet, so the first call can be refused. Ask again a few times. */
async function call(path: string, body: unknown, tries = 6): Promise<{ status: number; json: unknown }> {
  let last: unknown;
  for (let i = 0; i < tries; i += 1) {
    try {
      const res = await fetch(`${URL_}${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${TOKEN}` },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(30_000),
      });
      const text = await res.text();
      return { status: res.status, json: text ? JSON.parse(text) : null };
    } catch (err) {
      last = err;
      await sleep(2000 * (i + 1));
    }
  }
  throw new Error(`the server did not answer: ${(last as Error)?.message ?? last}`);
}

async function claim(): Promise<void> {
  await mkdir(WORK, { recursive: true });
  if (URL_ === '' || TOKEN === '') {
    log('MANYTHREADS_BACKUP_URL or MANYTHREADS_BACKUP_TOKEN is not set: nothing to ask');
    await writeFile(join(WORK, 'none'), 'no server\n');
    return;
  }
  let answer: { status: number; json: unknown };
  try {
    answer = await call('/api/backup-job/claim', {});
  } catch (err) {
    // A server that is being replaced by a deploy is not a failed job: the next ask, five minutes on, finds it.
    log(`could not ask the server: ${(err as Error).message}`);
    await writeFile(join(WORK, 'none'), 'unreachable\n');
    return;
  }
  if (answer.status !== 200) {
    log(`the server answered ${answer.status} to the claim (${JSON.stringify(answer.json).slice(0, 200)})`);
    await writeFile(join(WORK, 'none'), `status ${answer.status}\n`);
    if (answer.status === 401) process.exitCode = 1; // a wrong token is a real fault: show it as a failed job
    return;
  }
  const run = (answer.json as { run: Assignment | null }).run;
  if (!run) {
    log('no backup is due');
    await writeFile(join(WORK, 'none'), 'nothing due\n');
    return;
  }
  log(`backup ${run.runId} is due: destination ${run.destination}, keep ${run.retention}`);
  await writeFile(join(WORK, 'run.json'), JSON.stringify(run), { mode: 0o600 });
  await writeFile(join(WORK, 'run.env'), `BACKUP_RETENTION=${Number(run.retention)}\nBACKUP_DESTINATION=${run.destination === 's3' ? 's3' : 'pvc'}\n`, { mode: 0o600 });
}

async function report(runId: string, body: { result: 'ok' | 'failed'; setName?: string; bytes?: number; message: string }): Promise<void> {
  const res = await call('/api/backup-job/report', { runId, ...body, message: body.message.slice(0, 390) });
  if (res.status !== 200) throw new Error(`the server answered ${res.status} to the report`);
}

/** Sum of the `file.<name>.bytes` lines of a manifest, and whether it ends `complete=yes`. */
function readManifest(text: string): { complete: boolean; bytes: number } {
  let bytes = 0;
  for (const line of text.split('\n')) {
    const m = /^file\..+\.bytes=(\d+)$/.exec(line);
    if (m) bytes += Number(m[1]);
  }
  return { complete: /^complete=yes$/m.test(text), bytes };
}

async function finish(): Promise<void> {
  let run: Assignment;
  try {
    run = JSON.parse(await readFile(join(WORK, 'run.json'), 'utf8')) as Assignment;
  } catch {
    log('nothing was due');
    return;
  }
  const result = (await readFile(join(WORK, 'dump.result'), 'utf8').catch(() => 'failed the dump step did not finish')).trim();
  if (!result.startsWith('ok ')) {
    const why = result.replace(/^failed\s*/, '').trim() || 'the dump step failed';
    log(`the dump failed: ${why}`);
    await report(run.runId, { result: 'failed', message: `The backup could not be taken: ${why}` });
    return;
  }
  const setName = result.slice(3).trim();
  if (!SET_NAME.test(setName)) {
    await report(run.runId, { result: 'failed', message: 'The dump step did not name its backup.' });
    return;
  }
  const dir = join(BACKUPS, setName);
  try {
    const manifest = readManifest(await readFile(join(dir, 'manifest.txt'), 'utf8'));
    if (!manifest.complete) throw new Error('the manifest of the new backup is not complete');
    if (run.destination === 'pvc') {
      log(`backup ${setName} is on the cluster volume (${manifest.bytes} bytes)`);
      await report(run.runId, { result: 'ok', setName, bytes: manifest.bytes, message: `Backup ${setName} written to the cluster volume.` });
      return;
    }
    if (!run.s3) throw new Error('the destination is S3-compatible storage but no bucket came with the run');
    const target: S3Target = { ...run.s3 };
    const client = createClient(target);
    try {
      log(`copying ${setName} to s3://${target.bucket}/${target.prefix}${setName}/`);
      const sent = await uploadSet(client, target, setName, dir);
      const removed = await pruneSets(client, target, run.retention);
      log(`copied ${sent} bytes; removed ${removed.length} old backup(s) from the bucket`);
      // the copy in the bucket is checked, so the one on the volume is no longer needed
      await rm(dir, { recursive: true, force: true });
      await report(run.runId, { result: 'ok', setName, bytes: sent, message: `Backup ${setName} copied to the bucket "${target.bucket}"${removed.length > 0 ? `; ${removed.length} older one(s) removed` : ''}.` });
    } finally {
      client.destroy();
    }
  } catch (err) {
    const why = run.destination === 's3' && run.s3 ? describeError(err, run.s3) : (err as Error).message;
    log(`failed: ${(err as Error).message}`);
    await report(run.runId, {
      result: 'failed',
      setName,
      message: run.destination === 's3' ? `Backup ${setName} was taken but could not be copied to the bucket: ${why} It stays on the cluster volume.` : `Backup ${setName} could not be checked: ${why}`,
    });
  }
}

function s3FromEnv(): S3Target {
  const e = process.env;
  const need = (name: string): string => {
    const v = (e[`MANYTHREADS_S3_${name}`] ?? '').trim();
    if (v === '') throw new Error(`set MANYTHREADS_S3_${name}`);
    return v;
  };
  const prefix = (e['MANYTHREADS_S3_PREFIX'] ?? 'manythreads-backups/').trim().replace(/^\/+/, '');
  return {
    endpoint: (e['MANYTHREADS_S3_ENDPOINT'] ?? '').trim().replace(/\/+$/, ''),
    region: (e['MANYTHREADS_S3_REGION'] ?? 'us-east-1').trim(),
    bucket: need('BUCKET'),
    prefix: prefix === '' ? '' : prefix.replace(/\/*$/, '/'),
    pathStyle: ['1', 'true', 'yes', 'on'].includes((e['MANYTHREADS_S3_FORCE_PATH_STYLE'] ?? '').toLowerCase()),
    accessKeyId: need('ACCESS_KEY'),
    secretAccessKey: need('SECRET_KEY'),
  };
}

async function list(): Promise<void> {
  const t = s3FromEnv();
  const client = createClient(t);
  for (const name of await listSets(client, t)) console.log(name);
  client.destroy();
}

async function fetchSet(args: string[]): Promise<void> {
  const t = s3FromEnv();
  const client = createClient(t);
  try {
    const want = args[args.indexOf('--set') + 1] ?? 'latest';
    const dest = args[args.indexOf('--dest') + 1];
    if (!dest || args.indexOf('--dest') < 0) throw new Error('say where to put it: --dest <folder>');
    const sets = await listSets(client, t);
    const name = want === 'latest' ? sets.at(-1) : want;
    if (!name || !sets.includes(name)) throw new Error(`no such backup in the bucket (there are ${sets.length}: ${sets.slice(-5).join(', ') || 'none'})`);
    const target = join(dest, name);
    await stat(target).then(
      () => {
        throw new Error(`${target} exists already; choose another folder`);
      },
      () => undefined,
    );
    const names = await downloadSet(client, t, name, target);
    console.log(`${target}  (${names.length} files)`);
  } finally {
    client.destroy();
  }
}

const [command, ...rest] = process.argv.slice(2);
const commands: Record<string, () => Promise<void>> = { claim, finish, list, fetch: () => fetchSet(rest) };
const run = command ? commands[command] : undefined;
if (!run) {
  console.error('usage: main.ts claim | finish | list | fetch --set <name|latest> --dest <folder>');
  process.exit(2);
}
run().catch((err: unknown) => {
  console.error(`backup-job ${command}: ${(err as Error).message}`);
  process.exit(1);
});
