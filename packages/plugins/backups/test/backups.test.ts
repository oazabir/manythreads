import { CreateBucketCommand, GetObjectCommand, ListObjectsV2Command } from '@aws-sdk/client-s3';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { BackupsResponse, ClaimBackupResponse, TestBackupS3Response } from '@manythreads/shared';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createRepoWorld, personas, type RepoWorld } from '../../repo-git/test/world.ts';
import { createClient, downloadSet, endpointProblem, listSets, normalizePrefix, pruneSets, uploadSet, type S3Target } from '../src/s3.ts';
import { TICK_QUEUE } from '../src/tick.ts';

// Backups through the real server: who may read and change the schedule and destination, what a change writes and audits, that the bucket's secret key is sealed and never
// comes back, the timer that queues a slot once, the backup job's token and its two calls, and the runs nobody finished. Against a real S3 server (MinIO from deploy/compose)
// when MANYTHREADS_TEST_S3=1: the connection test, a copy of a backup to the bucket, pruning and reading it back.

const { omar, nadia } = personas;
vi.setConfig({ testTimeout: 180_000 });
const URL = '/api/workspace/backups';
const TOKEN = `mtb_${'a1'.repeat(32)}`;
const live = process.env['MANYTHREADS_TEST_S3'] === '1';
const MINIO = {
  endpoint: process.env['MANYTHREADS_TEST_S3_ENDPOINT'] ?? 'http://127.0.0.1:9000',
  region: 'us-east-1',
  bucket: 'manythreads-backups-test',
  prefix: `t${Date.now().toString(36)}/`,
  pathStyle: true,
  accessKeyId: process.env['MANYTHREADS_TEST_S3_ACCESS_KEY'] ?? 'manythreads',
  secretAccessKey: process.env['MANYTHREADS_TEST_S3_SECRET_KEY'] ?? 'manythreads-secret',
} satisfies S3Target;

let w: RepoWorld;
beforeAll(async () => {
  process.env['MANYTHREADS_BACKUP_TOKEN'] = TOKEN;
  w = await createRepoWorld();
}, 240_000);
afterAll(async () => {
  await w?.close();
  delete process.env['MANYTHREADS_BACKUP_TOKEN'];
});

const state = async () => BackupsResponse.parse((await w.call(omar, 'GET', URL)).body).state;
const num = async (sql: string, values: unknown[] = []): Promise<number> => w.system(async (tx) => Number((await tx.query<{ n: string }>(sql, values)).rows[0]!.n));
const until = async (fn: () => Promise<boolean>, what: string, ms = 60_000): Promise<void> => {
  const deadline = Date.now() + ms;
  while (!(await fn())) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
};
const tick = async () => {
  const before = await num('SELECT count(*) AS n FROM app.jobs WHERE queue = $1 AND state = $2', [TICK_QUEUE, 'done']);
  await w.system(async (tx) => {
    await tx.query("SELECT app.enqueue_job($1, '{}'::jsonb, NULL, NULL)", [TICK_QUEUE]);
  });
  await until(async () => (await num('SELECT count(*) AS n FROM app.jobs WHERE queue = $1 AND state = $2', [TICK_QUEUE, 'done'])) > before, 'the timer');
};
const job = (path: string, token: string | null, body: unknown = {}) =>
  fetch(`${w.server.url}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
const audit = (type: string) => num('SELECT count(*) AS n FROM app.events WHERE type = $1', [type]);
const clearRuns = () => w.system((tx) => tx.query('DELETE FROM app.backup_runs'));
const put = (body: unknown) => w.call(omar, 'PUT', URL, body);

describe('the schedule and the destination', () => {
  it('starts as the chart always ran it: every night at 02:15 UTC, seven kept, on the cluster volume, with no job seen', async () => {
    const s = await state();
    expect(s.settings).toMatchObject({ enabled: true, weekdays: [0, 1, 2, 3, 4, 5, 6], hour: 2, minute: 15, retention: 7, destination: 'pvc' });
    expect(s.settings.nextRunAt).not.toBeNull();
    expect(new Date(s.settings.nextRunAt!).getUTCHours()).toBe(2);
    expect(new Date(s.settings.nextRunAt!).getUTCMinutes()).toBe(15);
    expect(s.settings.s3).toMatchObject({ endpoint: '', bucket: '', secretSet: false });
    expect(s.job).toEqual({ connected: false, lastSeenAt: null });
    expect(s.runs).toEqual([]);
  });

  it('is for workspace admins only', async () => {
    expect((await w.call(nadia, 'GET', URL)).status).toBe(403);
    expect((await w.call(nadia, 'PUT', URL, { enabled: false })).status).toBe(403);
    expect((await w.call(nadia, 'POST', `${URL}/run`)).status).toBe(403);
    expect((await w.call(nadia, 'POST', `${URL}/test-s3`, { s3: {} })).status).toBe(403);
    expect((await w.call(null, 'GET', URL)).status).toBe(401);
  });

  it('saves days, time and number kept, shows the next slot, and audits what changed', async () => {
    const before = await audit('backups.settings.changed');
    const res = await put({ weekdays: [3, 1], hour: 4, minute: 30, retention: 14 });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const s = BackupsResponse.parse(res.body).state;
    expect(s.settings).toMatchObject({ enabled: true, weekdays: [1, 3], hour: 4, minute: 30, retention: 14, destination: 'pvc' });
    expect([1, 3]).toContain(new Date(s.settings.nextRunAt!).getUTCDay());
    expect(await audit('backups.settings.changed')).toBe(before + 1);
  });

  it('writes nothing when told what is already so, and refuses what is out of bounds', async () => {
    const before = await audit('backups.settings.changed');
    expect((await put({ weekdays: [1, 3], hour: 4, minute: 30, retention: 14 })).status).toBe(200);
    expect(await audit('backups.settings.changed')).toBe(before);
    for (const bad of [{ hour: 24 }, { minute: 60 }, { retention: 0 }, { retention: 61 }, { weekdays: [] }, { weekdays: [7] }, { weekdays: [1, 1] }, { destination: 'ftp' }, { nope: 1 }, { s3: { nope: 1 } }]) {
      expect((await put(bad)).status, JSON.stringify(bad)).toBe(400);
    }
  });

  it('will not choose S3 until the bucket and both keys are filled in, nor accept the cloud metadata address', async () => {
    const need = async (body: unknown, words: RegExp) => {
      const res = await put(body);
      expect(res.status, JSON.stringify(res.body)).toBe(400);
      expect(JSON.stringify(res.body)).toMatch(words);
    };
    await need({ destination: 's3' }, /bucket name/);
    await need({ destination: 's3', s3: { bucket: 'b' } }, /access key ID/);
    await need({ destination: 's3', s3: { bucket: 'b', accessKeyId: 'k' } }, /secret access key/);
    await need({ destination: 's3', s3: { bucket: 'b', accessKeyId: 'k', secretAccessKey: 's', endpoint: 'http://169.254.169.254' } }, /metadata/);
    await need({ s3: { endpoint: 'ftp://x' } }, /http/);
    expect((await state()).settings.destination).toBe('pvc');
  });

  it('keeps the secret key sealed: never returned, never in the table, never in an audit line; replaced when a new one is typed', async () => {
    const SECRET = 'S3cr3t-Key-Value-0123456789';
    const res = await put({ destination: 's3', s3: { endpoint: 'http://minio.example:9000/', region: 'eu-west-1', bucket: 'bk', prefix: '/team//backups', pathStyle: true, accessKeyId: 'AKIAEXAMPLE', secretAccessKey: SECRET } });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(JSON.stringify(res.body)).not.toContain(SECRET);
    const s = (await state()).settings;
    expect(s).toMatchObject({ destination: 's3', s3: { endpoint: 'http://minio.example:9000', region: 'eu-west-1', bucket: 'bk', prefix: 'team/backups/', pathStyle: true, accessKeyId: 'AKIAEXAMPLE', secretSet: true } });
    const dump = await w.system(async (tx) => JSON.stringify((await tx.query('SELECT * FROM app.backup_settings')).rows) + JSON.stringify((await tx.query("SELECT payload FROM app.events WHERE type = 'backups.settings.changed'")).rows));
    expect(dump).not.toContain(SECRET);
    const secrets = await num('SELECT count(*) AS n FROM app.secrets');
    // a second save without a secret keeps the stored one; typing a new one replaces it (the old row goes)
    expect((await put({ s3: { bucket: 'bk2' } })).status).toBe(200);
    expect(await num('SELECT count(*) AS n FROM app.secrets')).toBe(secrets);
    expect((await put({ s3: { secretAccessKey: 'another-secret-0123456789' } })).status).toBe(200);
    expect(await num('SELECT count(*) AS n FROM app.secrets')).toBe(secrets);
    const claimed = await w.system((tx) => tx.query<{ secret_id: string }>('SELECT secret_id FROM app.backup_settings'));
    expect(claimed.rows[0]!.secret_id).toBeTruthy();
    const lines = await w.system(async (tx) => (await tx.query<{ payload: unknown }>("SELECT payload FROM app.events WHERE type = 'backups.settings.changed' ORDER BY id")).rows.map((r) => JSON.stringify(r.payload)).join('\n'));
    expect(lines).toContain('Secret access key');
    expect(lines).not.toContain('another-secret');
  });
});

describe('the connection test', () => {
  it('says what is missing, and gives a sentence for an address that answers nothing', async () => {
    const missing = TestBackupS3Response.parse((await w.call(omar, 'POST', `${URL}/test-s3`, { s3: { bucket: '' } })).body);
    expect(missing).toEqual({ ok: false, message: 'Fill in the bucket name.' });
    const refused = TestBackupS3Response.parse((await w.call(omar, 'POST', `${URL}/test-s3`, { s3: { endpoint: 'http://127.0.0.1:1', bucket: 'bk', accessKeyId: 'k', secretAccessKey: 's' } })).body);
    expect(refused.ok).toBe(false);
    expect(refused.message).toMatch(/Nothing answers at that address/);
  });

  it.runIf(live)('writes, reads back and removes a test file in a real bucket; names a wrong secret and a missing bucket', async () => {
    const admin = createClient(MINIO);
    await admin.send(new CreateBucketCommand({ Bucket: MINIO.bucket })).catch(() => undefined);
    const { prefix, ...rest } = MINIO;
    const good = TestBackupS3Response.parse((await w.call(omar, 'POST', `${URL}/test-s3`, { s3: { ...rest, prefix } })).body);
    expect(good).toMatchObject({ ok: true });
    expect(good.message).toMatch(/Connected/);
    const after = await admin.send(new ListObjectsV2Command({ Bucket: MINIO.bucket, Prefix: prefix }));
    expect(after.KeyCount ?? 0).toBe(0); // the test file was removed
    const wrong = TestBackupS3Response.parse((await w.call(omar, 'POST', `${URL}/test-s3`, { s3: { ...rest, prefix, secretAccessKey: 'not-the-secret' } })).body);
    expect(wrong).toMatchObject({ ok: false });
    expect(wrong.message).toMatch(/secret access key does not match/);
    const nobucket = TestBackupS3Response.parse((await w.call(omar, 'POST', `${URL}/test-s3`, { s3: { ...rest, prefix, bucket: 'no-such-bucket-here' } })).body);
    expect(nobucket.message).toMatch(/no bucket called/);
    // with nothing typed the saved secret is used: save the real one, then test with the fields blank
    expect((await put({ destination: 's3', s3: { ...rest, prefix, secretAccessKey: MINIO.secretAccessKey } })).status).toBe(200);
    expect(TestBackupS3Response.parse((await w.call(omar, 'POST', `${URL}/test-s3`, { s3: {} })).body)).toMatchObject({ ok: true });
  });
});

describe('the timer', () => {
  it('queues a slot that has passed once, not before the schedule was set, not when off', async () => {
    await clearRuns();
    await put({ destination: 'pvc', enabled: true, weekdays: [0, 1, 2, 3, 4, 5, 6], hour: new Date().getUTCHours(), minute: 0 });
    await tick();
    expect((await state()).runs).toEqual([]); // only just set: waits for its next slot
    await w.system((tx) => tx.query(`UPDATE app.backup_settings SET baseline_at = now() - interval '30 days'`));
    await tick();
    await tick();
    const runs = (await state()).runs;
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ trigger: 'scheduled', state: 'queued', result: null });
    await w.system((tx) => tx.query(`UPDATE app.backup_runs SET state = 'done', result = 'ok', finished_at = now()`));
    await put({ enabled: false });
    await tick();
    expect((await state()).runs).toHaveLength(1);
  });

  it('closes a run nobody picked up and a run the job never finished, and says so', async () => {
    await clearRuns();
    await w.system(async (tx) => {
      await tx.query(`INSERT INTO app.backup_runs (workspace_id, trigger, queued_at) SELECT id, 'manual', now() - interval '40 minutes' FROM app.workspaces LIMIT 1`);
    });
    const before = await audit('backups.run.finished');
    await tick();
    expect((await state()).runs[0]).toMatchObject({ state: 'done', result: 'failed' });
    expect((await state()).runs[0]!.message).toMatch(/No backup job picked this up/);
    await clearRuns();
    await w.system(async (tx) => {
      await tx.query(`INSERT INTO app.backup_runs (workspace_id, trigger, state, queued_at, started_at) SELECT id, 'manual', 'running', now() - interval '5 hours', now() - interval '4 hours' FROM app.workspaces LIMIT 1`);
    });
    await tick();
    expect((await state()).runs[0]).toMatchObject({ state: 'done', result: 'failed' });
    expect(await audit('backups.run.finished')).toBe(before + 2);
  });
});

describe('the backup job', () => {
  it('refuses a call with no token, a wrong token or a token of the wrong shape', async () => {
    expect((await job('/api/backup-job/claim', null)).status).toBe(401);
    expect((await job('/api/backup-job/claim', `mtb_${'0'.repeat(64)}`)).status).toBe(401);
    expect((await job('/api/backup-job/claim', 'nope')).status).toBe(401);
  });

  it('is handed a queued run once with its retention and destination; "Back up now" waits for it; one open run at a time', async () => {
    await clearRuns();
    await put({ enabled: true, destination: 'pvc', retention: 5 });
    expect((await w.call(omar, 'POST', `${URL}/run`)).status).toBe(202);
    expect((await w.call(omar, 'POST', `${URL}/run`)).status).toBe(409);
    expect((await state()).job.connected).toBe(false);
    const claim = ClaimBackupResponse.parse(await (await job('/api/backup-job/claim', TOKEN)).json());
    expect(claim.run).toMatchObject({ retention: 5, destination: 'pvc', s3: null });
    expect(ClaimBackupResponse.parse(await (await job('/api/backup-job/claim', TOKEN)).json()).run).toBeNull();
    const s = await state();
    expect(s.job.connected).toBe(true);
    expect(s.runs[0]).toMatchObject({ state: 'running', destination: 'pvc' });

    const before = await audit('backups.run.finished');
    const report = { runId: claim.run!.runId, result: 'ok', setName: '20261205T021500Z', bytes: 4096, message: 'Backup 20261205T021500Z written.' };
    expect((await job('/api/backup-job/report', TOKEN, report)).status).toBe(200);
    expect((await job('/api/backup-job/report', TOKEN, { ...report, result: 'failed' })).status).toBe(200); // a repeated report changes nothing
    expect((await state()).runs[0]).toMatchObject({ state: 'done', result: 'ok', setName: '20261205T021500Z', bytes: 4096, message: 'Backup 20261205T021500Z written.' });
    expect(await audit('backups.run.finished')).toBe(before + 1);
    expect((await job('/api/backup-job/report', TOKEN, { runId: '00000000-0000-7000-8000-000000000001', result: 'ok' })).status).toBe(404);
    expect((await job('/api/backup-job/report', TOKEN, { runId: report.runId, result: 'maybe' })).status).toBe(400);
  });

  it('is handed the bucket and its secret key for an S3 destination, and a run for an unfinished bucket fails with the reason', async () => {
    await clearRuns();
    const saved = await put({ destination: 's3', s3: { endpoint: 'http://minio.example:9000', bucket: 'bk', accessKeyId: 'AK', secretAccessKey: 'sk-0123456789', prefix: 'x/', pathStyle: true } });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    expect((await w.call(omar, 'POST', `${URL}/run`)).status).toBe(202);
    const run = ClaimBackupResponse.parse(await (await job('/api/backup-job/claim', TOKEN)).json()).run!;
    expect(run).toMatchObject({ destination: 's3', s3: { endpoint: 'http://minio.example:9000', bucket: 'bk', prefix: 'x/', accessKeyId: 'AK', secretAccessKey: 'sk-0123456789', pathStyle: true } });
    await job('/api/backup-job/report', TOKEN, { runId: run.runId, result: 'failed', message: 'x' });
    // the bucket's name is wiped behind the page's back (a restored database, a manual edit): the run fails at once and says why
    await w.system((tx) => tx.query(`UPDATE app.backup_settings SET s3_bucket = ''`));
    await clearRuns();
    await w.system((tx) => tx.query(`INSERT INTO app.backup_runs (workspace_id, trigger) SELECT id, 'scheduled' FROM app.workspaces LIMIT 1`));
    expect(ClaimBackupResponse.parse(await (await job('/api/backup-job/claim', TOKEN)).json()).run).toBeNull();
    expect((await state()).runs[0]).toMatchObject({ state: 'done', result: 'failed' });
    expect((await state()).runs[0]!.message).toMatch(/not set up: Fill in the bucket name/);
  });

  it('locks an address after ten refused tokens', async () => {
    const send = () => fetch(`${w.server.url}/api/backup-job/claim`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.88' }, body: '{}' });
    const statuses: number[] = [];
    for (let i = 0; i < 12; i++) statuses.push((await send()).status);
    expect(statuses.slice(0, 10).every((s) => s === 401 || s === 429)).toBe(true);
    expect(statuses.at(-1)).toBe(429);
  });
});

describe('the bucket helpers', () => {
  it('normalises a folder and refuses the metadata address', () => {
    expect(normalizePrefix('/a//b/../c')).toBe('a/b/c/');
    expect(normalizePrefix('')).toBe('');
    expect(normalizePrefix(' / ')).toBe('');
    expect(endpointProblem('')).toBeNull();
    expect(endpointProblem('https://s3.example.com')).toBeNull();
    expect(endpointProblem('http://169.254.169.254/latest')).toMatch(/metadata/);
    expect(endpointProblem('https://user:pw@x.example')).toMatch(/Leave the user name/);
  });

  it.runIf(live)('copies a backup into the bucket, checks it, keeps the newest few and reads one back identical', async () => {
    const t: S3Target = { ...MINIO, prefix: `${MINIO.prefix}copy/` };
    const client = createClient(t);
    await client.send(new CreateBucketCommand({ Bucket: t.bucket })).catch(() => undefined);
    const root = await mkdtemp(join(tmpdir(), 'backup-s3-'));
    try {
      const names = ['20261201T021500Z', '20261202T021500Z', '20261203T021500Z'];
      for (const name of names) {
        const dir = join(root, name);
        await mkdir(dir);
        await writeFile(join(dir, 'db-manythreads.dump'), Buffer.alloc(300_000, name));
        await writeFile(join(dir, 'manifest.txt'), `set=${name}\ncomplete=yes\n`);
        expect(await uploadSet(client, t, name, dir)).toBe(300_000 + `set=${name}\ncomplete=yes\n`.length);
      }
      expect(await listSets(client, t)).toEqual(names);
      // something that is not a set is left alone
      await client.send(new (await import('@aws-sdk/client-s3')).PutObjectCommand({ Bucket: t.bucket, Key: `${t.prefix}notes/readme.txt`, Body: 'keep me' }));
      expect(await pruneSets(client, t, 2)).toEqual(['20261201T021500Z']);
      expect(await listSets(client, t)).toEqual(['20261202T021500Z', '20261203T021500Z']);
      expect(await (await client.send(new GetObjectCommand({ Bucket: t.bucket, Key: `${t.prefix}notes/readme.txt` }))).Body?.transformToString()).toBe('keep me');
      const back = join(root, 'back');
      expect((await downloadSet(client, t, '20261203T021500Z', back)).sort()).toEqual(['db-manythreads.dump', 'manifest.txt']);
      expect((await readFile(join(back, 'db-manythreads.dump'))).equals(Buffer.alloc(300_000, '20261203T021500Z'))).toBe(true);
    } finally {
      await rm(root, { recursive: true, force: true });
      client.destroy();
    }
  });
});

// The job's own program (runner/main.ts), run as the pod runs it: `claim` asks this server, a stand-in for the dump step writes a set and `dump.result`, `finish` copies it and reports.
const RUNNER = join(import.meta.dirname, '..', 'runner', 'main.ts');
const TSX = join(import.meta.dirname, '..', '..', '..', '..', 'node_modules', '.bin', 'tsx');
const sh = promisify(execFile);
const runner = (command: string, env: Record<string, string>) => sh(TSX, [RUNNER, command], { env: { ...process.env, ...env }, timeout: 120_000 }).then((r) => r.stdout + r.stderr, (e: { stdout?: string; stderr?: string }) => `FAILED ${e.stdout ?? ''}${e.stderr ?? ''}`);
const exists = (path: string) => stat(path).then(() => true, () => false);

describe('the backup job end to end', () => {
  const SET = '20261206T021500Z';
  let root = '';
  const env = (): Record<string, string> => ({ HOME: root, BACKUP_WORK_DIR: join(root, 'work'), BACKUP_DIR: join(root, 'backups'), MANYTHREADS_BACKUP_URL: w.server.url, MANYTHREADS_BACKUP_TOKEN: TOKEN });
  const fakeDump = async (ok: boolean) => {
    const dir = join(root, 'backups', SET);
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, 'db-manythreads.dump'), Buffer.alloc(120_000, 7));
    await writeFile(join(dir, 'manifest.txt'), `set=${SET}\nfile.db-manythreads.dump.bytes=120000\ncomplete=yes\n`);
    await writeFile(join(root, 'work', 'dump.result'), ok ? `ok ${SET}\n` : 'failed pg_dump of manythreads failed\n');
  };
  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'backup-job-'));
    await mkdir(join(root, 'backups'), { recursive: true });
  });
  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
  });
  const fresh = async () => {
    await rm(join(root, 'work'), { recursive: true, force: true });
    await rm(join(root, 'backups', SET), { recursive: true, force: true });
    await clearRuns();
  };

  it('does nothing when nothing is due, and says a wrong token is a fault', async () => {
    await fresh();
    await put({ enabled: false });
    expect(await runner('claim', env())).toContain('no backup is due');
    expect(await exists(join(root, 'work', 'run.json'))).toBe(false);
    expect(await runner('finish', env())).toContain('nothing was due');
    expect(await runner('claim', { ...env(), MANYTHREADS_BACKUP_TOKEN: `mtb_${'9'.repeat(64)}` })).toMatch(/FAILED|answered 401/);
  });

  it('keeps a backup on the volume and reports it (destination: cluster volume)', async () => {
    await fresh();
    await put({ enabled: true, destination: 'pvc', retention: 3 });
    expect((await w.call(omar, 'POST', `${URL}/run`)).status).toBe(202);
    expect(await runner('claim', env())).toContain('destination pvc, keep 3');
    expect(await readFile(join(root, 'work', 'run.env'), 'utf8')).toBe('BACKUP_RETENTION=3\nBACKUP_DESTINATION=pvc\n');
    await fakeDump(true);
    expect(await runner('finish', env())).toContain('is on the cluster volume');
    expect(await exists(join(root, 'backups', SET))).toBe(true);
    expect((await state()).runs[0]).toMatchObject({ state: 'done', result: 'ok', setName: SET, bytes: 120_000, destination: 'pvc' });
  });

  it('reports a dump that failed, in the run\'s own words', async () => {
    await fresh();
    expect((await w.call(omar, 'POST', `${URL}/run`)).status).toBe(202);
    await runner('claim', env());
    await fakeDump(false);
    await runner('finish', env());
    const r = (await state()).runs[0]!;
    expect(r).toMatchObject({ state: 'done', result: 'failed' });
    expect(r.message).toBe('The backup could not be taken: pg_dump of manythreads failed');
  });

  it.runIf(live)('copies a backup to the bucket, keeps the newest few there, removes the local copy and reports the bucket (destination: S3)', async () => {
    await fresh();
    const t: S3Target = { ...MINIO, prefix: `${MINIO.prefix}job/` };
    const client = createClient(t);
    await client.send(new CreateBucketCommand({ Bucket: t.bucket })).catch(() => undefined);
    // two older backups are already in the bucket; the job keeps two in all
    for (const old of ['20261201T021500Z', '20261202T021500Z']) {
      const dir = join(root, 'old', old);
      await mkdir(dir, { recursive: true });
      await writeFile(join(dir, 'manifest.txt'), `set=${old}\ncomplete=yes\n`);
      await uploadSet(client, t, old, dir);
    }
    const { prefix, ...rest } = t;
    expect((await put({ enabled: true, destination: 's3', retention: 2, s3: { ...rest, prefix, secretAccessKey: MINIO.secretAccessKey } })).status).toBe(200);
    expect((await w.call(omar, 'POST', `${URL}/run`)).status).toBe(202);
    expect(await runner('claim', env())).toContain('destination s3, keep 2');
    expect(JSON.parse(await readFile(join(root, 'work', 'run.json'), 'utf8')).s3.secretAccessKey).toBe(MINIO.secretAccessKey);
    expect((await stat(join(root, 'work', 'run.json'))).mode & 0o777).toBe(0o600);
    await fakeDump(true);
    const out = await runner('finish', env());
    expect(out, out).toContain('copied');
    expect(await listSets(client, t)).toEqual(['20261202T021500Z', SET]);
    expect(await exists(join(root, 'backups', SET))).toBe(false);
    expect((await state()).runs[0]).toMatchObject({ state: 'done', result: 'ok', setName: SET, destination: 's3' });
    expect((await state()).runs[0]!.message).toMatch(/copied to the bucket "manythreads-backups-test"; 1 older one\(s\) removed/);
    // the people's way back: list and fetch with the same program
    const s3env = { ...env(), MANYTHREADS_S3_ENDPOINT: t.endpoint, MANYTHREADS_S3_BUCKET: t.bucket, MANYTHREADS_S3_PREFIX: t.prefix, MANYTHREADS_S3_ACCESS_KEY: t.accessKeyId, MANYTHREADS_S3_SECRET_KEY: t.secretAccessKey, MANYTHREADS_S3_FORCE_PATH_STYLE: 'true' };
    expect((await runner('list', s3env)).trim().split('\n')).toEqual(['20261202T021500Z', SET]);
    const dest = join(root, 'restored');
    const fetched = await sh(TSX, [RUNNER, 'fetch', '--set', 'latest', '--dest', dest], { env: { ...process.env, ...s3env } });
    expect(fetched.stdout).toContain(join(dest, SET));
    expect((await readdir(join(dest, SET))).sort()).toEqual(['db-manythreads.dump', 'manifest.txt']);
    client.destroy();
  });

  it.runIf(live)('says why the copy failed and keeps the backup on the volume when the bucket refuses (a wrong secret key)', async () => {
    await fresh();
    const { prefix, ...rest } = { ...MINIO, prefix: `${MINIO.prefix}bad/` };
    expect((await put({ enabled: true, destination: 's3', s3: { ...rest, prefix, secretAccessKey: MINIO.secretAccessKey } })).status).toBe(200);
    expect((await w.call(omar, 'POST', `${URL}/run`)).status).toBe(202);
    await runner('claim', env());
    const run = JSON.parse(await readFile(join(root, 'work', 'run.json'), 'utf8'));
    run.s3.secretAccessKey = 'wrong-secret-key';
    await writeFile(join(root, 'work', 'run.json'), JSON.stringify(run));
    await fakeDump(true);
    await runner('finish', env());
    const r = (await state()).runs[0]!;
    expect(r).toMatchObject({ state: 'done', result: 'failed', setName: SET });
    expect(r.message).toMatch(/could not be copied to the bucket: The secret access key does not match the access key ID\. It stays on the cluster volume\./);
    expect(await exists(join(root, 'backups', SET))).toBe(true);
  });
});
