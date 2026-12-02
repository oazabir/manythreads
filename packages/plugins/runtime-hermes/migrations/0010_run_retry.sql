-- runtime-hermes 0010 (P42-02): "Try again" on a run that failed. Forward-only: never edit once applied.
--
-- A failed run in a thread said so ("I couldn't answer: ...") and the person had to type the request again. Now one press starts a new run for the message that started the failed one.
-- The folded row keeps what that needs: the message (`message_id`) and, once somebody pressed it, when (`retried_at`), so the failed run stays on the page and is marked "Tried again".
--
-- Who may press it: the person who asked, and only for a run in a channel (a run in a person's own conversation has its own Try again in Chat), once, and only while they can still read the
-- channel and the message still exists. The function is a definer (it writes a system-only table and reads messages the caller may not), so it asks who the caller is through `lookup_*`.

ALTER TABLE app.run_view ADD COLUMN message_id uuid;
ALTER TABLE app.run_view ADD COLUMN retried_at timestamptz;

-- Answers `{ result, steps, botId, channelId, messageId }`; `result` is 'ok' (marked tried; the caller announces it), 'confirm' (it did steps and `p_confirm` is false: nothing changed),
-- 'busy' (a run of the same bot is still working in that thread) or 'denied' (not this caller's, not failed, already tried, no message, or the message is gone).
CREATE FUNCTION app.run_retry_request(p_run_id uuid, p_confirm boolean) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, app, pg_temp
AS $$
DECLARE
  v_actor uuid := app.actor();
  v_ws    uuid := app.workspace_id();
  v       app.run_view%ROWTYPE;
  v_steps integer;
BEGIN
  IF v_actor IS NULL OR v_ws IS NULL THEN
    RETURN jsonb_build_object('result', 'denied');
  END IF;
  SELECT * INTO v FROM app.run_view WHERE run_id = p_run_id AND workspace_id = v_ws FOR UPDATE;
  IF NOT FOUND OR v.conversation OR v.state <> 'failed' OR v.message_id IS NULL OR v.retried_at IS NOT NULL OR v.asker_id IS DISTINCT FROM v_actor THEN
    RETURN jsonb_build_object('result', 'denied');
  END IF;
  IF NOT app.lookup_channel_can(v.channel_id, 'read') THEN
    RETURN jsonb_build_object('result', 'denied');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM app.messages m WHERE m.id = v.message_id AND m.deleted_at IS NULL) THEN
    RETURN jsonb_build_object('result', 'denied');
  END IF;
  IF EXISTS (SELECT 1 FROM app.run_view o WHERE o.bot_id = v.bot_id AND o.channel_id = v.channel_id AND o.thread_root_id IS NOT DISTINCT FROM v.thread_root_id AND o.ended_at IS NULL AND o.run_id <> v.run_id) THEN
    RETURN jsonb_build_object('result', 'busy');
  END IF;
  v_steps := coalesce((v.counts ->> 'steps')::integer, 0);
  IF v_steps > 0 AND NOT p_confirm THEN
    RETURN jsonb_build_object('result', 'confirm', 'steps', v_steps);
  END IF;
  UPDATE app.run_view SET retried_at = now(), updated_at = now() WHERE run_id = p_run_id;
  RETURN jsonb_build_object('result', 'ok', 'steps', v_steps, 'botId', v.bot_id, 'channelId', v.channel_id, 'messageId', v.message_id);
END
$$;

GRANT CREATE ON SCHEMA app TO manythreads_system;
ALTER FUNCTION app.run_retry_request(uuid, boolean) OWNER TO manythreads_system;
REVOKE CREATE ON SCHEMA app FROM manythreads_system;
REVOKE ALL ON FUNCTION app.run_retry_request(uuid, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.run_retry_request(uuid, boolean) TO manythreads_app, manythreads_system;

COMMENT ON FUNCTION app.run_retry_request(uuid, boolean) IS 'Mark a failed run the caller asked as tried again: ok, confirm (it did steps), busy or denied.';
