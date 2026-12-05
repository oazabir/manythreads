-- agent-updates 0001: overnight updates of the agent programs (PLAN P44-01). Forward-only: never edit once applied.
--
-- `agent_update_settings`: for each of Claude Code, Codex and Hermes, whether an admin switched its update on and on which weekdays and at which hour (UTC) it runs.
-- `baseline_at` is when the schedule last changed: a slot earlier than it never fires, so switching an update on does not run a slot that already passed.
-- `agent_update_runs`: one row per update run, queued by the timer (a scheduled slot, at most once) or by an admin ("Update now", "Check now"), handed to the updater
-- once, and finished by the updater's report. At most one run per workspace and agent is open at a time.
-- `agent_updater`: the key of the program that does the work on the machine that builds the images (only its SHA-256 hash is kept, shown once at creation), when it
-- last asked for work, and the versions it saw.

CREATE TABLE app.agent_update_settings (
  workspace_id uuid NOT NULL REFERENCES app.workspaces (id) ON DELETE CASCADE,
  agent        text NOT NULL CHECK (agent IN ('claude', 'codex', 'hermes')),
  enabled      boolean NOT NULL DEFAULT false,
  weekdays     smallint[] NOT NULL DEFAULT '{0}' CHECK (cardinality(weekdays) BETWEEN 1 AND 7 AND weekdays <@ ARRAY[0, 1, 2, 3, 4, 5, 6]::smallint[]),
  hour         smallint NOT NULL DEFAULT 4 CHECK (hour BETWEEN 0 AND 23),
  baseline_at  timestamptz NOT NULL DEFAULT now(),
  updated_by   uuid REFERENCES app.actors (id) ON DELETE SET NULL,
  updated_at   timestamptz,
  PRIMARY KEY (workspace_id, agent)
);
CREATE INDEX agent_update_settings_updated_by ON app.agent_update_settings (updated_by) WHERE updated_by IS NOT NULL;
COMMENT ON TABLE app.agent_update_settings IS 'rls: workspace — W: workspace admins choose, for each agent program, whether it is updated overnight and on which weekdays and hour (UTC); bounded by CHECK.';

CREATE TABLE app.agent_update_runs (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES app.workspaces (id) ON DELETE CASCADE,
  agent        text NOT NULL CHECK (agent IN ('claude', 'codex', 'hermes')),
  trigger      text NOT NULL CHECK (trigger IN ('scheduled', 'manual')),
  check_only   boolean NOT NULL DEFAULT false,
  slot_at      timestamptz,
  state        text NOT NULL DEFAULT 'queued' CHECK (state IN ('queued', 'running', 'done')),
  result       text CHECK (result IN ('updated', 'current', 'failed', 'held')),
  from_version text CHECK (length(from_version) <= 80),
  to_version   text CHECK (length(to_version) <= 80),
  message      text CHECK (length(message) <= 400),
  requested_by uuid REFERENCES app.actors (id) ON DELETE SET NULL,
  queued_at    timestamptz NOT NULL DEFAULT now(),
  started_at   timestamptz,
  finished_at  timestamptz,
  CHECK ((state = 'done') = (result IS NOT NULL))
);
-- a scheduled slot makes one run; and an agent has one open run at a time
CREATE UNIQUE INDEX agent_update_runs_slot ON app.agent_update_runs (workspace_id, agent, slot_at) WHERE slot_at IS NOT NULL;
CREATE UNIQUE INDEX agent_update_runs_open ON app.agent_update_runs (workspace_id, agent) WHERE state <> 'done';
CREATE INDEX agent_update_runs_recent ON app.agent_update_runs (workspace_id, queued_at DESC);
CREATE INDEX agent_update_runs_requested_by ON app.agent_update_runs (requested_by) WHERE requested_by IS NOT NULL;
COMMENT ON TABLE app.agent_update_runs IS 'rls: workspace — R: workspace admins read the history; W: admins queue a manual run, the system role queues the scheduled ones and the updater''s report (through the system role) finishes them.';

CREATE TABLE app.agent_updater (
  workspace_id   uuid PRIMARY KEY REFERENCES app.workspaces (id) ON DELETE CASCADE,
  key_hash       text NOT NULL CHECK (key_hash ~ '^[0-9a-f]{64}$'),
  key_created_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at   timestamptz,
  seen_versions  jsonb,
  newest         jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE UNIQUE INDEX agent_updater_key_hash ON app.agent_updater (key_hash);
COMMENT ON TABLE app.agent_updater IS 'rls: workspace — W: a workspace admin makes a new updater key (only its hash is kept; the column cannot be read back); the system role records what the updater saw and found.';

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['agent_update_settings', 'agent_update_runs', 'agent_updater'] LOOP
    EXECUTE format('ALTER TABLE app.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE app.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY %I ON app.%I FOR ALL
         USING ((SELECT app.is_system()) OR (workspace_id = (SELECT app.workspace_id()) AND (SELECT app.workspace_role()) IN (''owner'', ''admin'')))
         WITH CHECK ((SELECT app.is_system()) OR (workspace_id = (SELECT app.workspace_id()) AND (SELECT app.workspace_role()) IN (''owner'', ''admin'')))',
      t || '_admin', t);
  END LOOP;
END $$;

GRANT SELECT ON app.agent_update_settings TO manythreads_app;
GRANT INSERT (workspace_id, agent, enabled, weekdays, hour, baseline_at, updated_by, updated_at) ON app.agent_update_settings TO manythreads_app;
GRANT UPDATE (enabled, weekdays, hour, baseline_at, updated_by, updated_at) ON app.agent_update_settings TO manythreads_app;

GRANT SELECT ON app.agent_update_runs TO manythreads_app;
GRANT INSERT (workspace_id, agent, trigger, check_only, requested_by) ON app.agent_update_runs TO manythreads_app;

-- the key's hash is written but never read back by a person's session
GRANT SELECT (workspace_id, key_created_at, last_seen_at, seen_versions, newest) ON app.agent_updater TO manythreads_app;
GRANT INSERT (workspace_id, key_hash, key_created_at) ON app.agent_updater TO manythreads_app;
GRANT UPDATE (key_hash, key_created_at) ON app.agent_updater TO manythreads_app;
