-- bookmarks 0002: a person may put their bookmarked threads in an order of their own (owner, 2026-12-07: "show the threads in order of their add, but let me drag and reposition them").
--
-- `position` is NULL until a person moves something. The order of a list is `coalesce(position, created_at in microseconds), id`, so every bookmark that was never moved keeps
-- the place its time of adding gives it (the first added first) and nothing had to be written for the rows that exist. Moving writes `position` for the rows that took part.
-- The guard that refused every change now refuses every change except this column; a person may update only their own rows and only this column.

ALTER TABLE app.bookmarks ADD COLUMN position bigint;

CREATE OR REPLACE FUNCTION app.bookmarks_guard() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, app, pg_temp
AS $$
BEGIN
  IF (to_jsonb(NEW) - 'position') IS DISTINCT FROM (to_jsonb(OLD) - 'position') THEN
    RAISE EXCEPTION 'a bookmark is never changed; remove it and add another' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;

CREATE POLICY bookmarks_update ON app.bookmarks FOR UPDATE
  USING (person_id = (SELECT app.person_id()))
  WITH CHECK (person_id = (SELECT app.person_id()));

GRANT UPDATE (position) ON app.bookmarks TO manythreads_app;
