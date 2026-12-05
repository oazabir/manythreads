-- backups 0001: scheduled backups of the install, set in Settings → Backups (PLAN P45-01). Forward-only: never edit once applied.
--
-- `backup_settings`: one row per workspace, made the first time an admin saves the page. Without a row the defaults apply (nightly at 02:15 UTC, seven kept, on the cluster's
-- backup volume: what the chart's job always did). `baseline_at` is when the schedule last changed: a slot earlier than it never fires. The bucket's secret key is not a
-- column: it is sealed by the platform's secret service (`secret_id` points at it) and read back only by the system role, to hand to the backup job.
-- `backup_runs`: one row per backup, queued by the timer (a scheduled slot, at most once) or by an admin ("Back up now"), handed to the backup job once, and finished by its
-- report. At most one run per workspace is open at a time.
-- `backup_job`: when the backup job last asked for work, so the page can say that no job is connected.

CREATE TABLE app.backup_settings (
  workspace_id  uuid PRIMARY KEY REFERENCES app.workspaces (id) ON DELETE CASCADE,
  enabled       boolean NOT NULL DEFAULT true,
  weekdays      smallint[] NOT NULL DEFAULT '{0,1,2,3,4,5,6}' CHECK (cardinality(weekdays) BETWEEN 1 AND 7 AND weekdays <@ ARRAY[0, 1, 2, 3, 4, 5, 6]::smallint[]),
  hour          smallint NOT NULL DEFAULT 2 CHECK (hour BETWEEN 0 AND 23),
  minute        smallint NOT NULL DEFAULT 15 CHECK (minute BETWEEN 0 AND 59),
  retention     smallint NOT NULL DEFAULT 7 CHECK (retention BETWEEN 1 AND 60),
  destination   text NOT NULL DEFAULT 'pvc' CHECK (destination IN ('pvc', 's3')),
  s3_endpoint   text NOT NULL DEFAULT '' CHECK (length(s3_endpoint) <= 300),
  s3_region     text NOT NULL DEFAULT 'us-east-1' CHECK (length(s3_region) <= 60),
  s3_bucket     text NOT NULL DEFAULT '' CHECK (length(s3_bucket) <= 80),
  s3_prefix     text NOT NULL DEFAULT 'manythreads-backups/' CHECK (length(s3_prefix) <= 120),
  s3_path_style boolean NOT NULL DEFAULT false,
  s3_access_key text NOT NULL DEFAULT '' CHECK (length(s3_access_key) <= 200),
  secret_id     uuid REFERENCES app.secrets (id),
  baseline_at   timestamptz NOT NULL DEFAULT now(),
  updated_by    uuid REFERENCES app.actors (id) ON DELETE SET NULL,
  updated_at    timestamptz
);
CREATE INDEX backup_settings_secret ON app.backup_settings (secret_id) WHERE secret_id IS NOT NULL;
CREATE INDEX backup_settings_updated_by ON app.backup_settings (updated_by) WHERE updated_by IS NOT NULL;
COMMENT ON TABLE app.backup_settings IS 'rls: workspace — W: workspace admins read and write the schedule, the number of backups kept and the destination (a cluster volume or an S3-compatible bucket); the bucket''s secret key is secret_id, never a column; the system role reads it to hand to the backup job.';
CREATE TRIGGER workspace_refs_guard BEFORE INSERT OR UPDATE OF workspace_id, secret_id ON app.backup_settings
  FOR EACH ROW EXECUTE FUNCTION app.workspace_refs_guard();

CREATE TABLE app.backup_runs (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES app.workspaces (id) ON DELETE CASCADE,
  trigger      text NOT NULL CHECK (trigger IN ('scheduled', 'manual')),
  slot_at      timestamptz,
  state        text NOT NULL DEFAULT 'queued' CHECK (state IN ('queued', 'running', 'done')),
  result       text CHECK (result IN ('ok', 'failed')),
  destination  text CHECK (destination IN ('pvc', 's3')),
  set_name     text CHECK (set_name ~ '^[0-9]{8}T[0-9]{6}Z$'),
  bytes        bigint CHECK (bytes >= 0),
  message      text CHECK (length(message) <= 400),
  requested_by uuid REFERENCES app.actors (id) ON DELETE SET NULL,
  queued_at    timestamptz NOT NULL DEFAULT now(),
  started_at   timestamptz,
  finished_at  timestamptz,
  CHECK ((state = 'done') = (result IS NOT NULL))
);
-- a scheduled slot makes one run; and a workspace has one open run at a time
CREATE UNIQUE INDEX backup_runs_slot ON app.backup_runs (workspace_id, slot_at) WHERE slot_at IS NOT NULL;
CREATE UNIQUE INDEX backup_runs_open ON app.backup_runs (workspace_id) WHERE state <> 'done';
CREATE INDEX backup_runs_recent ON app.backup_runs (workspace_id, queued_at DESC);
CREATE INDEX backup_runs_requested_by ON app.backup_runs (requested_by) WHERE requested_by IS NOT NULL;
COMMENT ON TABLE app.backup_runs IS 'rls: workspace — R: workspace admins read the history; W: admins queue a manual run, the system role queues the scheduled ones, hands them to the backup job and records its report.';

CREATE TABLE app.backup_job (
  workspace_id uuid PRIMARY KEY REFERENCES app.workspaces (id) ON DELETE CASCADE,
  last_seen_at timestamptz NOT NULL
);
COMMENT ON TABLE app.backup_job IS 'rls: workspace — R: workspace admins see when the backup job last asked for work; W: the system role, on every such call.';

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['backup_settings', 'backup_runs', 'backup_job'] LOOP
    EXECUTE format('ALTER TABLE app.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE app.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY %I ON app.%I FOR ALL
         USING ((SELECT app.is_system()) OR (workspace_id = (SELECT app.workspace_id()) AND (SELECT app.workspace_role()) IN (''owner'', ''admin'')))
         WITH CHECK ((SELECT app.is_system()) OR (workspace_id = (SELECT app.workspace_id()) AND (SELECT app.workspace_role()) IN (''owner'', ''admin'')))',
      t || '_admin', t);
  END LOOP;
END $$;

GRANT SELECT ON app.backup_settings TO manythreads_app;
GRANT INSERT (workspace_id, enabled, weekdays, hour, minute, retention, destination, s3_endpoint, s3_region, s3_bucket, s3_prefix, s3_path_style, s3_access_key, secret_id, baseline_at, updated_by, updated_at)
  ON app.backup_settings TO manythreads_app;
GRANT UPDATE (enabled, weekdays, hour, minute, retention, destination, s3_endpoint, s3_region, s3_bucket, s3_prefix, s3_path_style, s3_access_key, secret_id, baseline_at, updated_by, updated_at)
  ON app.backup_settings TO manythreads_app;

GRANT SELECT ON app.backup_runs TO manythreads_app;
GRANT INSERT (workspace_id, trigger, requested_by) ON app.backup_runs TO manythreads_app;

GRANT SELECT ON app.backup_job TO manythreads_app;
