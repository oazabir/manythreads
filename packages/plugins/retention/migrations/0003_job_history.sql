-- retention 0003: how long a workspace keeps the history of finished timer jobs (PLAN P39-03). Forward-only: never edit once applied.
--
-- A timer job is one run of the platform's own repeating work (a queue listed in app.job_schedules). Nothing reads a finished one, and a site
-- makes tens of thousands a day, so they are removed after `keep_days` (7 unless an admin changes it). The rows of app.jobs belong to the
-- kernel and are readable and deletable by the system role only; this table holds the choice and what the last cleanup did.
-- Workspace admins read and change the number of days; only the system role writes `last_cleanup`. `updated_at` is NULL until an admin
-- changes it.

CREATE TABLE app.job_history_settings (
  workspace_id uuid PRIMARY KEY REFERENCES app.workspaces (id) ON DELETE CASCADE,
  keep_days    integer NOT NULL DEFAULT 7 CHECK (keep_days BETWEEN 1 AND 365),
  last_cleanup jsonb,
  updated_by   uuid REFERENCES app.actors (id) ON DELETE SET NULL,
  updated_at   timestamptz
);
CREATE INDEX job_history_settings_updated_by ON app.job_history_settings (updated_by) WHERE updated_by IS NOT NULL;
COMMENT ON TABLE app.job_history_settings IS 'rls: workspace — W: workspace admins set how many days finished timer jobs are kept (bounded by CHECK); only the system role writes the summary of the last cleanup.';

ALTER TABLE app.job_history_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.job_history_settings FORCE ROW LEVEL SECURITY;
CREATE POLICY job_history_settings_admin ON app.job_history_settings FOR ALL
  USING ((SELECT app.is_system()) OR (workspace_id = (SELECT app.workspace_id()) AND (SELECT app.workspace_role()) IN ('owner', 'admin')))
  WITH CHECK ((SELECT app.is_system()) OR (workspace_id = (SELECT app.workspace_id()) AND (SELECT app.workspace_role()) IN ('owner', 'admin')));
GRANT SELECT ON app.job_history_settings TO manythreads_app;
GRANT INSERT (workspace_id, keep_days, updated_by, updated_at) ON app.job_history_settings TO manythreads_app;
GRANT UPDATE (keep_days, updated_by, updated_at) ON app.job_history_settings TO manythreads_app;
