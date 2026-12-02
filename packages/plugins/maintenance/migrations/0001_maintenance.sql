-- maintenance 0001: the weekly housekeeping and tuning of the installation (PLAN P43-01). Forward-only: never edit once applied.
--
-- One row per workspace holds what its admins chose (on or off, the weekday and hour in UTC, which tasks run, how many days two of them keep) and, written
-- by the system role only, what the newest real run and the newest preview did and whether a run is in flight. Workspace owners and admins read and change
-- the choices; nobody but the system role writes the results. `baseline_at` is when the schedule last changed: a weekly slot earlier than it never
-- fires, so switching maintenance on on a Wednesday does not run last Sunday's slot at once.
--
-- It also gives the platform's own queue tables a tighter automatic vacuum and cheap indexes for the date tests the tasks make, and one narrow door
-- (`app.maintenance_analyze`) through which the system role may refresh table statistics (only the owner may ANALYZE).

CREATE TABLE app.maintenance_settings (
  workspace_id   uuid PRIMARY KEY REFERENCES app.workspaces (id) ON DELETE CASCADE,
  enabled        boolean NOT NULL DEFAULT true,
  weekday        smallint NOT NULL DEFAULT 0 CHECK (weekday BETWEEN 0 AND 6),
  hour           smallint NOT NULL DEFAULT 3 CHECK (hour BETWEEN 0 AND 23),
  disabled_tasks text[] NOT NULL DEFAULT '{}' CHECK (disabled_tasks <@ ARRAY['outbox', 'jobs', 'links', 'statistics']::text[]),
  outbox_days    integer NOT NULL DEFAULT 14 CHECK (outbox_days BETWEEN 7 AND 365),
  jobs_days      integer NOT NULL DEFAULT 30 CHECK (jobs_days BETWEEN 7 AND 365),
  baseline_at    timestamptz NOT NULL DEFAULT now(),
  last_run       jsonb,
  last_preview   jsonb,
  running_run_id uuid,
  running_since  timestamptz,
  updated_by     uuid REFERENCES app.actors (id) ON DELETE SET NULL,
  updated_at     timestamptz
);
CREATE INDEX maintenance_settings_updated_by ON app.maintenance_settings (updated_by) WHERE updated_by IS NOT NULL;
COMMENT ON TABLE app.maintenance_settings IS 'rls: workspace — W: workspace admins choose when the weekly maintenance runs, which tasks run and how many days two of them keep (bounded by CHECK); only the system role writes the results and the running mark.';

ALTER TABLE app.maintenance_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.maintenance_settings FORCE ROW LEVEL SECURITY;
CREATE POLICY maintenance_settings_admin ON app.maintenance_settings FOR ALL
  USING ((SELECT app.is_system()) OR (workspace_id = (SELECT app.workspace_id()) AND (SELECT app.workspace_role()) IN ('owner', 'admin')))
  WITH CHECK ((SELECT app.is_system()) OR (workspace_id = (SELECT app.workspace_id()) AND (SELECT app.workspace_role()) IN ('owner', 'admin')));
GRANT SELECT ON app.maintenance_settings TO manythreads_app;
GRANT INSERT (workspace_id, enabled, weekday, hour, disabled_tasks, outbox_days, jobs_days, baseline_at, updated_by, updated_at) ON app.maintenance_settings TO manythreads_app;
GRANT UPDATE (enabled, weekday, hour, disabled_tasks, outbox_days, jobs_days, baseline_at, updated_by, updated_at) ON app.maintenance_settings TO manythreads_app;

-- Dates the tasks test, on the queue tables. BRIN: a few kilobytes however large the table, and almost free to keep current, because these columns grow
-- with the row's position in the table. A partial index leaves out the rows nobody removes.
CREATE INDEX outbox_done_brin ON app.outbox USING brin (done_at) WHERE done_at IS NOT NULL;
CREATE INDEX outbox_processed_brin ON app.outbox_processed USING brin (processed_at);
CREATE INDEX jobs_finished_brin ON app.jobs USING brin (finished_at) WHERE state IN ('done', 'dead');

-- The queue tables rewrite every row several times (ready, running, done): vacuum them at 2% dead rows, not the default 20%, and refresh their statistics
-- at 5% changed, so the planner never works from last week's picture of a table that turns over daily.
ALTER TABLE app.jobs SET (autovacuum_vacuum_scale_factor = 0.02, autovacuum_analyze_scale_factor = 0.05);
ALTER TABLE app.outbox SET (autovacuum_vacuum_scale_factor = 0.02, autovacuum_analyze_scale_factor = 0.05);
ALTER TABLE app.outbox_processed SET (autovacuum_vacuum_scale_factor = 0.05, autovacuum_analyze_scale_factor = 0.05);

-- The door for the statistics task. Only the owner of a table may ANALYZE it, and the system role owns none, so a function owned by the migrating role
-- does it for tables of schema `app` whose rows changed by more than 5% (and at least 1,000) since their last analyze, or that were never analysed and
-- hold more than 1,000 rows; the most changed first, at most `p_limit`. ANALYZE takes a lock that blocks neither reads nor writes. `p_dry_run` only counts.
-- Returns how many tables qualified and how many it refreshed.
CREATE FUNCTION app.maintenance_analyze(p_limit integer, p_dry_run boolean)
  RETURNS TABLE (candidates integer, refreshed integer)
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, app, pg_temp
AS $$
DECLARE
  r      record;
  v_seen integer := 0;
  v_done integer := 0;
BEGIN
  IF p_limit IS NULL OR p_limit < 1 OR p_limit > 200 THEN
    RAISE EXCEPTION 'maintenance_analyze: limit must be between 1 and 200' USING ERRCODE = '22023';
  END IF;
  FOR r IN
    SELECT s.relname
      FROM pg_stat_user_tables s
      JOIN pg_class c ON c.oid = s.relid
     WHERE s.schemaname = 'app' AND c.relkind = 'r'
       AND (s.n_mod_since_analyze > greatest(1000, s.n_live_tup / 20)
            OR (s.last_analyze IS NULL AND s.last_autoanalyze IS NULL AND s.n_live_tup > 1000))
     ORDER BY s.n_mod_since_analyze DESC, s.relname
     LIMIT p_limit
  LOOP
    v_seen := v_seen + 1;
    IF NOT p_dry_run THEN
      EXECUTE format('ANALYZE %I.%I', 'app', r.relname);
      v_done := v_done + 1;
    END IF;
  END LOOP;
  RETURN QUERY SELECT v_seen, v_done;
END;
$$;
REVOKE ALL ON FUNCTION app.maintenance_analyze(integer, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.maintenance_analyze(integer, boolean) TO manythreads_system;
COMMENT ON FUNCTION app.maintenance_analyze(integer, boolean) IS
  'The weekly statistics task''s door: ANALYZE for tables of schema app whose rows changed a lot since their last analyze. System role only.';
