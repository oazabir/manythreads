-- maintenance 0002: the statistics task must not depend on counters a restart wipes. Forward-only: never edit once applied.
--
-- 0001 chose tables by `n_mod_since_analyze`, which lives in the statistics collector's counters. A database restart after a crash resets those
-- counters, and the live site showed it: tables of 10 MB read as holding 2 rows and none was a candidate. A table is now also a candidate when the
-- database has no record of analysing it in the last 14 days (`last_analyze` and `last_autoanalyze` are empty after a reset too) and it is at least
-- 1 MB, biggest first. Tables that changed a lot are still first. Same door, same grants: only the body changes.
CREATE OR REPLACE FUNCTION app.maintenance_analyze(p_limit integer, p_dry_run boolean)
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
            OR (coalesce(greatest(s.last_analyze, s.last_autoanalyze), '-infinity'::timestamptz) < now() - interval '14 days'
                AND pg_total_relation_size(s.relid) >= 1048576))
     ORDER BY s.n_mod_since_analyze DESC, pg_total_relation_size(s.relid) DESC, s.relname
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
COMMENT ON FUNCTION app.maintenance_analyze(integer, boolean) IS
  'The weekly statistics task''s door: ANALYZE for tables of schema app that changed a lot since their last analyze, or that have not been analysed for 14 days and hold at least 1 MB. System role only.';
