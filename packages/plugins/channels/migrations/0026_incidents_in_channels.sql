-- An incident's channel is an ordinary channel (owner, 2026-12-06: "there should only be channels"). Until now `app.incidents_open` filed it in a group of its own,
-- "Incidents", which the sidebar drew as a second section. It now goes in the team's "Channels" group like any other channel; the channels already in an
-- "Incidents" group are moved there and the empty group is dropped. (A group the team made on purpose, under another name, is not touched.)

CREATE OR REPLACE FUNCTION app.incidents_open(p_team_id uuid, p_name text, p_title text) RETURNS TABLE (channel_id uuid, incident_id uuid, name text)
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, app, pg_temp
AS $$
#variable_conflict use_column
DECLARE
  v_ws      uuid;
  v_person  uuid;
  v_group   uuid;
  v_name    text;
  v_channel uuid;
  v_inc     uuid;
  v_n       integer := 1;
BEGIN
  IF app.actor() IS NULL OR NOT coalesce(app.lookup_can_team(p_team_id, 'post'), false) OR coalesce(app.workspace_role(), '') = 'guest' THEN
    RAISE EXCEPTION 'only a member of the team can open an incident' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT a.ref_id INTO v_person FROM app.actors a WHERE a.id = app.actor() AND a.kind = 'person';
  IF v_person IS NULL THEN
    RAISE EXCEPTION 'only a person can open an incident' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_name !~ '^[a-z0-9][a-z0-9-]{0,55}$' OR length(btrim(coalesce(p_title, ''))) NOT BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION 'bad incident name or title' USING ERRCODE = 'check_violation';
  END IF;
  SELECT t.workspace_id INTO v_ws FROM app.teams t WHERE t.id = p_team_id AND t.archived_at IS NULL;
  IF v_ws IS NULL OR v_ws <> app.workspace_id() THEN
    RAISE EXCEPTION 'no such team' USING ERRCODE = 'foreign_key_violation';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('channels.incident:' || p_team_id::text, 0));
  INSERT INTO app.channel_groups (workspace_id, team_id, name, position) VALUES (v_ws, p_team_id, 'Channels', 0)
  ON CONFLICT (team_id, name) DO NOTHING;
  SELECT g.id INTO v_group FROM app.channel_groups g WHERE g.team_id = p_team_id AND g.name = 'Channels';
  v_name := p_name;
  WHILE EXISTS (SELECT 1 FROM app.channels c WHERE c.team_id = p_team_id AND c.name = v_name AND c.kind = 'channel') LOOP
    v_n := v_n + 1;
    v_name := p_name || '-' || v_n::text;
    IF v_n > 50 THEN
      RAISE EXCEPTION 'too many incidents with this name today' USING ERRCODE = 'unique_violation';
    END IF;
  END LOOP;
  INSERT INTO app.channels (workspace_id, team_id, group_id, name, kind, private, purpose, position, created_by)
  VALUES (v_ws, p_team_id, v_group, v_name, 'channel', false, left('Incident: ' || btrim(p_title), 250),
          (SELECT coalesce(max(c.position), 0) + 1 FROM app.channels c WHERE c.team_id = p_team_id), app.actor())
  RETURNING id INTO v_channel;
  INSERT INTO app.channel_members (channel_id, person_id) VALUES (v_channel, v_person) ON CONFLICT DO NOTHING;
  INSERT INTO app.incidents (workspace_id, team_id, channel_id, title, opened_by)
  VALUES (v_ws, p_team_id, v_channel, btrim(p_title), app.actor())
  RETURNING id INTO v_inc;
  RETURN QUERY SELECT v_channel, v_inc, v_name;
END
$$;

INSERT INTO app.channel_groups (workspace_id, team_id, name, position)
SELECT DISTINCT g.workspace_id, g.team_id, 'Channels', 0 FROM app.channel_groups g WHERE g.name = 'Incidents'
ON CONFLICT (team_id, name) DO NOTHING;

UPDATE app.channels c SET group_id = main.id
  FROM app.channel_groups inc JOIN app.channel_groups main ON main.team_id = inc.team_id AND main.name = 'Channels'
 WHERE c.group_id = inc.id AND inc.name = 'Incidents';

DELETE FROM app.channel_groups g WHERE g.name = 'Incidents' AND NOT EXISTS (SELECT 1 FROM app.channels c WHERE c.group_id = g.id);
