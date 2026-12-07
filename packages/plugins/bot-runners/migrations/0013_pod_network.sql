-- bot-runners 0013: what an agent pod may reach on the internet (PLAN.md P47-10, docs/plugins/claude-pods.md "Pod network"; owner decision 2026-12-07). Forward-only and
-- additive: a server one version back never reads the new table or column, and its inserts take the defaults (open internet, follow the workspace).
--
--   app.pod_network_settings   one row per workspace, made when an admin first saves. `default_network` is `open` (a pod reaches the internet as the chart's `claudePod.egress` says,
--                              unchanged) or `closed` (a pod's web traffic goes through the platform's allow-list proxy and only the listed sites answer). `groups` are the ids of the
--                              predefined destination groups that are switched on (the list of groups lives in packages/shared, `POD_NETWORK_GROUPS`; an unknown id is refused by the
--                              route and ignored when the list is built), `hosts` the admin's own host names (checked by the route; a host the route would refuse never reaches the
--                              proxy because the controller checks it again). Workspace admins read and write it; the system role reads it for the pod controller.
--   bot_runners.network        a pod runner's own choice: `inherit` (the workspace's), `open` or `closed`. Only a Claude Code or Codex pod runner can leave `inherit` (CHECK). It is not in
--                              `bot_runners_for_team`: a team never learns how a runner is held.
CREATE TABLE app.pod_network_settings (
  workspace_id    uuid PRIMARY KEY REFERENCES app.workspaces (id) ON DELETE CASCADE,
  default_network text NOT NULL DEFAULT 'open' CHECK (default_network IN ('open', 'closed')),
  groups          text[] NOT NULL DEFAULT '{}' CHECK (cardinality(groups) <= 40),
  hosts           text[] NOT NULL DEFAULT '{}' CHECK (cardinality(hosts) <= 100),
  updated_by      uuid REFERENCES app.actors (id) ON DELETE SET NULL,
  updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX pod_network_settings_updated_by ON app.pod_network_settings (updated_by) WHERE updated_by IS NOT NULL;
COMMENT ON TABLE app.pod_network_settings IS 'rls: workspace — W: what an agent pod may reach on the internet (open, or closed with allowed sites only); workspace owners and admins read and write it, the system reads it for the pod controller.';

ALTER TABLE app.pod_network_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.pod_network_settings FORCE ROW LEVEL SECURITY;
CREATE POLICY pod_network_settings_admin ON app.pod_network_settings FOR ALL
  USING ((SELECT app.is_system()) OR (workspace_id = (SELECT app.workspace_id()) AND (SELECT app.workspace_role()) IN ('owner', 'admin')))
  WITH CHECK ((SELECT app.is_system()) OR (workspace_id = (SELECT app.workspace_id()) AND (SELECT app.workspace_role()) IN ('owner', 'admin')));
GRANT SELECT, INSERT, UPDATE ON app.pod_network_settings TO manythreads_app;

ALTER TABLE app.bot_runners
  ADD COLUMN network text NOT NULL DEFAULT 'inherit' CHECK (network IN ('inherit', 'open', 'closed')),
  ADD CONSTRAINT bot_runners_network_pod CHECK (network = 'inherit' OR kind IN ('claude_cli', 'codex_cli'));
COMMENT ON COLUMN app.bot_runners.network IS 'A pod runner''s own internet choice (P47-10): inherit (the workspace''s), open or closed. Claude Code and Codex pod runners only (CHECK); set only by PUT /api/admin/bot-runners/:id/network. Admin-only, never in a team view.';
