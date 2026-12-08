-- channels 0027: message priority (PLAN P49-01). Forward-only: never edit once applied.
--
-- A person's top-level message in a channel or a direct message may be marked Important or Urgent (the mark itself lives in `messages.meta.priority`, written by
-- the server). A mark may ask readers to acknowledge the message, and an Urgent one may ask for persistent notifications: the people it is for are told again
-- every 5 minutes, up to 10 times, until they acknowledge it or reply. This file adds the two small tables behind that and the function that names who acknowledged.
--
--  * message_acks: one row per message and person who pressed Acknowledge (never a bot). Whoever can read the channel reads the rows (the same hoisted
--    visibility set as the reactions); a person adds and removes only their own, and only for a message of that channel. The row goes with the message.
--  * message_nudges: the reminder state of a message that asked for persistent notifications: one row while reminders are still due (`round` is how many
--    rounds were sent, `next_at` when the next one is due). Only the minute job reads and changes it (system role); the sender's post inserts the first row (round 0)
--    for a message of their own that asked for it, and nothing else. The job deletes the row when it finishes, so the table holds only messages still being repeated.
--  * app.message_ack_people: the names of who acknowledged, for the messages the caller can read. `people` and `actors` show a caller only their own row, so
--    the names come from a definer function (like app.message_authors, 0005) that joins the message ids to the caller's readable channels first; it answers the
--    count and whether the caller acknowledged, and the newest (or oldest) few people of each message, in one statement.

-- message_acks (C) ---------------------------------------------------------------------------------------------------------
CREATE TABLE app.message_acks (
  message_id uuid NOT NULL REFERENCES app.messages (id) ON DELETE CASCADE,
  channel_id uuid NOT NULL REFERENCES app.channels (id) ON DELETE CASCADE,
  person_id  uuid NOT NULL REFERENCES app.people (id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (message_id, person_id)
);
CREATE INDEX message_acks_channel ON app.message_acks (channel_id);
CREATE INDEX message_acks_person ON app.message_acks (person_id);
COMMENT ON TABLE app.message_acks IS 'rls: team — C: who acknowledged a message that asked for it; readable with the channel (app.visible_channel_ids), a person adds and removes only their own row.';

ALTER TABLE app.message_acks ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.message_acks FORCE ROW LEVEL SECURITY;
CREATE POLICY message_acks_select ON app.message_acks FOR SELECT
  USING ((SELECT app.is_system()) OR channel_id = ANY ((SELECT app.visible_channel_ids('read'))::uuid[]));
-- a person (never a bot: a bot has no person id) acknowledges as themself, for a message of the channel the row names (that lookup is read through the messages policy)
CREATE POLICY message_acks_insert ON app.message_acks FOR INSERT WITH CHECK (
  (SELECT app.is_system()) OR (
    person_id = (SELECT app.person_id())
    AND channel_id = ANY ((SELECT app.visible_channel_ids('read'))::uuid[])
    AND EXISTS (SELECT 1 FROM app.messages m WHERE m.id = message_id AND m.channel_id = message_acks.channel_id)));
CREATE POLICY message_acks_delete ON app.message_acks FOR DELETE
  USING ((SELECT app.is_system()) OR person_id = (SELECT app.person_id()));
GRANT SELECT, INSERT, DELETE ON app.message_acks TO manythreads_app;

-- message_nudges (C) -------------------------------------------------------------------------------------------------------
CREATE TABLE app.message_nudges (
  message_id   uuid PRIMARY KEY REFERENCES app.messages (id) ON DELETE CASCADE,
  workspace_id uuid NOT NULL REFERENCES app.workspaces (id) ON DELETE CASCADE,
  channel_id   uuid NOT NULL REFERENCES app.channels (id) ON DELETE CASCADE,
  round        integer NOT NULL DEFAULT 0 CHECK (round BETWEEN 0 AND 10),
  next_at      timestamptz NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX message_nudges_due ON app.message_nudges (next_at);
CREATE INDEX message_nudges_channel ON app.message_nudges (channel_id);
CREATE INDEX message_nudges_workspace ON app.message_nudges (workspace_id);
COMMENT ON TABLE app.message_nudges IS 'rls: team — C: reminders still due for an urgent message with persistent notifications; the minute job (system) reads and changes them, the sender''s post inserts the first one.';

ALTER TABLE app.message_nudges ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.message_nudges FORCE ROW LEVEL SECURITY;
CREATE POLICY message_nudges_system ON app.message_nudges FOR ALL
  USING ((SELECT app.is_system())) WITH CHECK ((SELECT app.is_system()));
-- the first row, written in the post's own transaction: only for the sender's own message that holds `meta.priority.persistent`, in a channel they may post in, before any round was sent
CREATE POLICY message_nudges_insert ON app.message_nudges FOR INSERT WITH CHECK (
  workspace_id = (SELECT app.workspace_id()) AND round = 0
  AND channel_id = ANY ((SELECT app.visible_channel_ids('post'))::uuid[])
  AND EXISTS (SELECT 1 FROM app.messages m
               WHERE m.id = message_id AND m.channel_id = message_nudges.channel_id AND m.author_id = (SELECT app.actor())
                 AND m.thread_root_id IS NULL AND m.meta -> 'priority' ->> 'persistent' = 'true'));
GRANT INSERT ON app.message_nudges TO manythreads_app;

-- Who acknowledged ---------------------------------------------------------------------------------------------------------
-- For each of up to 500 message ids the caller can read: how many people acknowledged (`total`), whether the caller did (`mine`) and the first `p_limit` of them, newest
-- first (`p_newest`) or oldest first, named by their display name. A message in a channel the caller cannot read, an unknown id and a bot's actor give nothing.
CREATE FUNCTION app.message_ack_people(p_message_ids uuid[], p_limit integer, p_newest boolean)
  RETURNS TABLE (message_id uuid, actor_id uuid, display_name text, created_at timestamptz, total integer, mine boolean)
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, app, pg_temp
AS $$
#variable_conflict use_column
DECLARE
  v_visible uuid[];
  v_me uuid;
BEGIN
  IF p_message_ids IS NULL OR cardinality(p_message_ids) = 0 OR app.actor() IS NULL THEN
    RETURN;
  END IF;
  v_visible := app.visible_channel_ids('read');
  IF cardinality(v_visible) = 0 THEN
    RETURN;
  END IF;
  v_me := app.person_id();
  RETURN QUERY
  SELECT s.message_id, s.actor_id, s.display_name, s.created_at, s.total, s.mine
    FROM (
      SELECT k.message_id, a.id AS actor_id, coalesce(p.display_name, 'Someone') AS display_name, k.created_at,
             count(*) OVER (PARTITION BY k.message_id)::integer AS total,
             coalesce(bool_or(k.person_id = v_me) OVER (PARTITION BY k.message_id), false) AS mine,
             row_number() OVER (PARTITION BY k.message_id
                                ORDER BY CASE WHEN p_newest THEN k.created_at END DESC, CASE WHEN p_newest THEN k.person_id END DESC,
                                         k.created_at ASC, k.person_id ASC) AS rank
        FROM app.message_acks k
        JOIN app.actors a ON a.kind = 'person' AND a.ref_id = k.person_id AND a.workspace_id = app.workspace_id()
        LEFT JOIN app.people p ON p.id = k.person_id AND p.workspace_id = a.workspace_id
       WHERE k.message_id = ANY (p_message_ids[1:500]) AND k.channel_id = ANY (v_visible)
    ) s
   WHERE s.rank <= greatest(coalesce(p_limit, 5), 0)
   ORDER BY s.message_id, s.rank;
END
$$;
REVOKE ALL ON FUNCTION app.message_ack_people(uuid[], integer, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.message_ack_people(uuid[], integer, boolean) TO manythreads_app;
