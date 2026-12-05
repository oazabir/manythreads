import { conflict, createLockout, forbidden, HttpError, json, route, type HttpRequest, type PluginContext, type PluginTx } from '@manythreads/sdk';
import {
  abuseLimit,
  BACKUP_DEFAULT,
  BACKUP_DESTINATION_LABELS,
  BackupsResponse,
  ClaimBackupRequest,
  ClaimBackupResponse,
  claimBackupRoute,
  getBackupsRoute,
  reportBackupRoute,
  ReportBackupRequest,
  ReportBackupResponse,
  RunBackupResponse,
  runBackupRoute,
  setBackupsRoute,
  SetBackupsRequest,
  testBackupS3Route,
  TestBackupS3Request,
  TestBackupS3Response,
  type BackupDestination,
  type BackupJobAssignment,
  type BackupsState,
} from '@manythreads/shared';
import { RUN_COLUMNS, SETTING_COLUMNS, toSettings, toState, type RunRow, type SettingRow } from './rows.ts';
import { endpointProblem, normalizePrefix, testTarget, type S3Target } from './s3.ts';
import { bearerJobToken, tokenMatches } from './token.ts';

// Settings → Backups: read and change when the install is backed up and where the backups go, ask for one now, test the bucket. Workspace owners and admins only (the tables'
// policies say the same). The backup job's two calls carry its token and nothing else. A change is an audited event; the bucket's secret key is sealed and never leaves except to the job.

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;
const FIFTEEN_MINUTES = 15 * 60_000;

async function requireWorkspaceAdmin(tx: PluginTx): Promise<void> {
  const role = (await tx.query<{ role: string | null }>('SELECT app.workspace_role() AS role')).rows[0]?.role;
  if (role !== 'owner' && role !== 'admin') throw forbidden('Only workspace admins can manage backups.');
}

const dayList = (days: readonly number[]): string => [...days].sort((a, b) => a - b).map((d) => WEEKDAYS[d]!.slice(0, 3)).join(', ');
const clock = (h: number, m: number): string => `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
const onOff = (v: boolean): string => (v ? 'on' : 'off');

export async function loadState(tx: PluginTx, workspaceId: string, now: Date): Promise<BackupsState> {
  const setting = (await tx.query<SettingRow>(`SELECT ${SETTING_COLUMNS} FROM app.backup_settings WHERE workspace_id = $1::uuid`, [workspaceId])).rows[0];
  const runs = (await tx.query<RunRow>(`SELECT ${RUN_COLUMNS} FROM app.backup_runs WHERE workspace_id = $1::uuid ORDER BY queued_at DESC, id LIMIT 30`, [workspaceId])).rows;
  const seen = (await tx.query<{ last_seen_at: Date }>('SELECT last_seen_at FROM app.backup_job WHERE workspace_id = $1::uuid', [workspaceId])).rows[0];
  return toState(setting, runs, seen?.last_seen_at ?? null, now);
}

/** What is missing before a bucket can be used, as one sentence, or null. */
export function s3Problem(t: Pick<S3Target, 'bucket' | 'accessKeyId' | 'endpoint'> & { secretSet: boolean }): string | null {
  if (t.bucket.trim() === '') return 'Fill in the bucket name.';
  if (t.accessKeyId.trim() === '') return 'Fill in the access key ID.';
  if (!t.secretSet) return 'Fill in the secret access key.';
  return endpointProblem(t.endpoint);
}

export function registerRoutes(ctx: PluginContext): void {
  const now = (): Date => ctx.runtime.now();

  ctx.http.route({
    method: getBackupsRoute.method,
    path: getBackupsRoute.path,
    schema: { response: BackupsResponse },
    handler: route(async (_req, tx) => {
      await requireWorkspaceAdmin(tx);
      return json({ state: await loadState(tx, tx.actor.workspaceId, now()) });
    }),
  });

  ctx.http.route({
    method: setBackupsRoute.method,
    path: setBackupsRoute.path,
    rateLimit: abuseLimit(setBackupsRoute.method, setBackupsRoute.path),
    schema: { body: SetBackupsRequest, response: BackupsResponse },
    handler: route(async (req, tx) => {
      await requireWorkspaceAdmin(tx);
      const body = SetBackupsRequest.parse(req.body);
      const workspaceId = tx.actor.workspaceId;
      const at = now();
      const row = (await tx.query<SettingRow>(`SELECT ${SETTING_COLUMNS} FROM app.backup_settings WHERE workspace_id = $1::uuid`, [workspaceId])).rows[0];
      const before = toSettings(row, at);
      const s3in = body.s3 ?? {};
      const next = {
        enabled: body.enabled ?? before.enabled,
        weekdays: body.weekdays ? [...body.weekdays].sort((a, b) => a - b) : before.weekdays,
        hour: body.hour ?? before.hour,
        minute: body.minute ?? before.minute,
        retention: body.retention ?? before.retention,
        destination: body.destination ?? before.destination,
        s3: {
          endpoint: (s3in.endpoint ?? before.s3.endpoint).replace(/\/+$/, ''),
          region: (s3in.region ?? before.s3.region) || 'us-east-1',
          bucket: s3in.bucket ?? before.s3.bucket,
          prefix: s3in.prefix !== undefined ? normalizePrefix(s3in.prefix) : before.s3.prefix,
          pathStyle: s3in.pathStyle ?? before.s3.pathStyle,
          accessKeyId: s3in.accessKeyId ?? before.s3.accessKeyId,
        },
      };
      const newSecret = s3in.secretAccessKey !== undefined && s3in.secretAccessKey !== '';
      if (next.destination === 's3') {
        const problem = s3Problem({ ...next.s3, secretSet: before.s3.secretSet || newSecret });
        if (problem) throw new HttpError(400, 'validation_failed', problem);
      } else {
        const problem = endpointProblem(next.s3.endpoint);
        if (problem) throw new HttpError(400, 'validation_failed', problem);
      }

      const changes: Array<{ setting: string; from: string; to: string }> = [];
      const add = (setting: string, from: string, to: string): void => {
        if (from !== to) changes.push({ setting, from: from.slice(0, 80), to: to.slice(0, 80) });
      };
      add('Backups', onOff(before.enabled), onOff(next.enabled));
      add('Days', dayList(before.weekdays), dayList(next.weekdays));
      add('Time (UTC)', clock(before.hour, before.minute), clock(next.hour, next.minute));
      add('Backups kept', String(before.retention), String(next.retention));
      add('Destination', BACKUP_DESTINATION_LABELS[before.destination], BACKUP_DESTINATION_LABELS[next.destination]);
      add('Bucket address', before.s3.endpoint || 'Amazon S3', next.s3.endpoint || 'Amazon S3');
      add('Bucket region', before.s3.region, next.s3.region);
      add('Bucket name', before.s3.bucket, next.s3.bucket);
      add('Bucket folder', before.s3.prefix, next.s3.prefix);
      add('Path-style addresses', onOff(before.s3.pathStyle), onOff(next.s3.pathStyle));
      add('Access key ID', before.s3.accessKeyId, next.s3.accessKeyId);
      if (newSecret) add('Secret access key', before.s3.secretSet ? 'set' : 'none', 'changed');
      // Saying what is already so writes nothing and leaves no audit line.
      if (changes.length > 0) {
        const oldSecretId = row?.secret_id ?? null;
        let secretId = oldSecretId;
        if (newSecret) secretId = await ctx.secrets.put(tx, s3in.secretAccessKey!);
        const scheduleChanged = next.enabled !== before.enabled || dayList(next.weekdays) !== dayList(before.weekdays) || next.hour !== before.hour || next.minute !== before.minute;
        const baseline = scheduleChanged || !row ? at : row.baseline_at;
        const values = [
          workspaceId, next.enabled, next.weekdays, next.hour, next.minute, next.retention, next.destination,
          next.s3.endpoint, next.s3.region, next.s3.bucket, next.s3.prefix, next.s3.pathStyle, next.s3.accessKeyId, secretId, baseline, tx.actor.id, at,
        ];
        if (row) {
          await tx.query(
            `UPDATE app.backup_settings SET enabled = $2, weekdays = $3::smallint[], hour = $4, minute = $5, retention = $6, destination = $7, s3_endpoint = $8, s3_region = $9,
               s3_bucket = $10, s3_prefix = $11, s3_path_style = $12, s3_access_key = $13, secret_id = $14::uuid, baseline_at = $15, updated_by = $16::uuid, updated_at = $17
             WHERE workspace_id = $1::uuid`,
            values,
          );
        } else {
          await tx.query(
            `INSERT INTO app.backup_settings (workspace_id, enabled, weekdays, hour, minute, retention, destination, s3_endpoint, s3_region, s3_bucket, s3_prefix, s3_path_style, s3_access_key,
               secret_id, baseline_at, updated_by, updated_at)
             VALUES ($1::uuid, $2, $3::smallint[], $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14::uuid, $15, $16::uuid, $17)`,
            values,
          );
        }
        // the old key's row goes after the setting stopped pointing at it
        if (newSecret && oldSecretId) await ctx.secrets.delete(tx, oldSecretId);
        await ctx.audit.emit(tx, { type: 'backups.settings.changed', workspaceId, changedBy: tx.actor.id, changes: changes.slice(0, 16), changedAt: at.toISOString() });
      }
      return json({ state: await loadState(tx, workspaceId, at) });
    }),
  });

  ctx.http.route({
    method: runBackupRoute.method,
    path: runBackupRoute.path,
    rateLimit: abuseLimit(runBackupRoute.method, runBackupRoute.path),
    schema: { response: RunBackupResponse },
    handler: route(async (_req, tx) => {
      await requireWorkspaceAdmin(tx);
      const settings = toSettings((await tx.query<SettingRow>(`SELECT ${SETTING_COLUMNS} FROM app.backup_settings WHERE workspace_id = $1::uuid`, [tx.actor.workspaceId])).rows[0], now());
      if (settings.destination === 's3') {
        const problem = s3Problem(settings.s3);
        if (problem) throw new HttpError(400, 'validation_failed', `The destination is S3-compatible storage, but it is not set up: ${problem}`);
      }
      const open = (await tx.query('SELECT 1 FROM app.backup_runs WHERE workspace_id = $1::uuid AND state <> \'done\'', [tx.actor.workspaceId])).rows.length > 0;
      if (open) throw conflict('A backup is already waiting or running.');
      await tx.query(`INSERT INTO app.backup_runs (workspace_id, trigger, requested_by) VALUES ($1::uuid, 'manual', $2::uuid)`, [tx.actor.workspaceId, tx.actor.id]);
      return json({ queued: true as const }, 202);
    }),
  });

  ctx.http.route({
    method: testBackupS3Route.method,
    path: testBackupS3Route.path,
    rateLimit: abuseLimit(testBackupS3Route.method, testBackupS3Route.path),
    schema: { body: TestBackupS3Request, response: TestBackupS3Response },
    handler: route(async (req, tx) => {
      await requireWorkspaceAdmin(tx);
      const body = TestBackupS3Request.parse(req.body);
      const workspaceId = tx.actor.workspaceId;
      const row = (await tx.query<SettingRow>(`SELECT ${SETTING_COLUMNS} FROM app.backup_settings WHERE workspace_id = $1::uuid`, [workspaceId])).rows[0];
      const saved = toSettings(row, now()).s3;
      const given = body.s3;
      const typedSecret = given.secretAccessKey !== undefined && given.secretAccessKey !== '' ? given.secretAccessKey : null;
      const target = {
        endpoint: (given.endpoint ?? saved.endpoint).replace(/\/+$/, ''),
        region: (given.region ?? saved.region) || 'us-east-1',
        bucket: given.bucket ?? saved.bucket,
        prefix: given.prefix !== undefined ? normalizePrefix(given.prefix) : saved.prefix,
        pathStyle: given.pathStyle ?? saved.pathStyle,
        accessKeyId: given.accessKeyId ?? saved.accessKeyId,
      };
      const problem = s3Problem({ ...target, secretSet: typedSecret !== null || saved.secretSet });
      if (problem) return json({ ok: false, message: problem });
      const secretAccessKey = typedSecret ?? (await ctx.db.system((sys) => ctx.secrets.get(sys, row!.secret_id!), { workspaceId }));
      return json(await testTarget({ ...target, secretAccessKey }));
    }),
  });

  // --- The backup job's calls (no signed-in person; the token is the credential) -----------------------------------------------------------------------------

  // Refused tokens per client address: ten in fifteen minutes lock the address for fifteen minutes (docs/deploy/rate-limits.md).
  const tokenLock = createLockout({ now, max: 10, windowMs: FIFTEEN_MINUTES, lockMs: FIFTEEN_MINUTES });
  function requireJob(req: HttpRequest): void {
    const check = tokenLock.check(req.ip);
    if (check.locked) throw new HttpError(429, 'rate_limited', 'Too many refused tokens. Wait and try again.', { 'retry-after': String(Math.max(1, Math.ceil(check.retryAfterMs / 1000))) });
    const given = bearerJobToken(req.headers['authorization']);
    if (given === null || !tokenMatches(given, process.env['MANYTHREADS_BACKUP_TOKEN'])) {
      tokenLock.fail(req.ip);
      throw new HttpError(401, 'unauthenticated', 'That token is not accepted.');
    }
  }

  ctx.http.route({
    method: claimBackupRoute.method,
    path: claimBackupRoute.path,
    public: true,
    rateLimit: abuseLimit(claimBackupRoute.method, claimBackupRoute.path),
    rateLimitBy: 'address',
    schema: { body: ClaimBackupRequest, response: ClaimBackupResponse },
    handler: async (req) => {
      requireJob(req);
      ClaimBackupRequest.parse(req.body ?? {});
      const at = now();
      const run = await ctx.db.system(async (tx): Promise<BackupJobAssignment | null> => {
        await tx.query(
          `INSERT INTO app.backup_job (workspace_id, last_seen_at) SELECT id, $1 FROM app.workspaces ON CONFLICT (workspace_id) DO UPDATE SET last_seen_at = EXCLUDED.last_seen_at`,
          [at],
        );
        const next = (
          await tx.query<{ id: string; workspace_id: string; trigger: 'scheduled' | 'manual' }>(
            `SELECT id, workspace_id, trigger FROM app.backup_runs WHERE state = 'queued' ORDER BY queued_at, id LIMIT 1 FOR UPDATE SKIP LOCKED`,
          )
        ).rows[0];
        if (!next) return null;
        const setting = (await tx.query<SettingRow>(`SELECT ${SETTING_COLUMNS} FROM app.backup_settings WHERE workspace_id = $1::uuid`, [next.workspace_id])).rows[0];
        const s = toSettings(setting, at);
        const refuse = async (message: string): Promise<null> => {
          await tx.query(`UPDATE app.backup_runs SET state = 'done', result = 'failed', destination = $2, message = $3, started_at = $4, finished_at = $4 WHERE id = $1::uuid`, [next.id, s.destination, message, at]);
          await ctx.audit.emit(tx, {
            type: 'backups.run.finished', workspaceId: next.workspace_id, runId: next.id, trigger: next.trigger, result: 'failed', destination: s.destination, setName: null, bytes: null, finishedAt: at.toISOString(),
          });
          return null;
        };
        let s3: BackupJobAssignment['s3'] = null;
        if (s.destination === 's3') {
          const problem = s3Problem(s.s3);
          if (problem || !setting?.secret_id) return refuse(`The destination is S3-compatible storage, but it is not set up: ${problem ?? 'fill in the secret access key.'}`);
          const secretAccessKey = await ctx.secrets.get(tx, setting.secret_id);
          s3 = { endpoint: s.s3.endpoint, region: s.s3.region, bucket: s.s3.bucket, prefix: normalizePrefix(s.s3.prefix), pathStyle: s.s3.pathStyle, accessKeyId: s.s3.accessKeyId, secretAccessKey };
        }
        await tx.query(`UPDATE app.backup_runs SET state = 'running', started_at = $2, destination = $3 WHERE id = $1::uuid`, [next.id, at, s.destination]);
        return { runId: next.id, retention: s.retention, destination: s.destination as BackupDestination, s3 };
      });
      return json(ClaimBackupResponse.parse({ run }));
    },
  });

  ctx.http.route({
    method: reportBackupRoute.method,
    path: reportBackupRoute.path,
    public: true,
    rateLimit: abuseLimit(reportBackupRoute.method, reportBackupRoute.path),
    rateLimitBy: 'address',
    schema: { body: ReportBackupRequest, response: ReportBackupResponse },
    handler: async (req) => {
      requireJob(req);
      const body = ReportBackupRequest.parse(req.body);
      const at = now();
      await ctx.db.system(async (tx) => {
        const run = (
          await tx.query<RunRow & { workspace_id: string }>(`SELECT workspace_id, ${RUN_COLUMNS} FROM app.backup_runs WHERE id = $1::uuid FOR UPDATE`, [body.runId])
        ).rows[0];
        if (!run) throw new HttpError(404, 'not_found', 'No such run.');
        // a run that is already finished stays as it is: a repeated report changes nothing
        if (run.state === 'done') return;
        await tx.query(
          `UPDATE app.backup_runs SET state = 'done', result = $2, set_name = $3, bytes = $4, message = $5, started_at = coalesce(started_at, $6), finished_at = $6 WHERE id = $1::uuid`,
          [run.id, body.result, body.setName ?? null, body.bytes ?? null, body.message ?? null, at],
        );
        await ctx.audit.emit(tx, {
          type: 'backups.run.finished',
          workspaceId: run.workspace_id,
          runId: run.id,
          trigger: run.trigger,
          result: body.result,
          destination: run.destination,
          setName: body.setName ?? null,
          bytes: body.bytes ?? null,
          finishedAt: at.toISOString(),
        });
      });
      return json({ ok: true as const });
    },
  });
}

export { BACKUP_DEFAULT };
