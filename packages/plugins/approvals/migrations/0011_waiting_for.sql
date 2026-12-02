-- approvals 0011 (P42-04): who a pending question is waiting for, by name. Forward-only: never edit once applied.
--
-- The card said "Waiting for role:on-call." because only the stored scope was known. `app.approvals_deciders` (0010) already says who may decide one, but only to the system role. This
-- is the read the list routes use: for the approvals the caller asked about (and may read: a team they can read), up to four display names in alphabetical order and how many in all.
-- A definer, because the deciders and their names are read past what the caller's own role may select; it returns nothing for an approval the caller cannot read (the rule of `approvals_select`), an approval that is not
-- pending, or one nobody may decide.

CREATE FUNCTION app.approvals_waiting_for(p_ids uuid[]) RETURNS TABLE (o_id uuid, o_names text[], o_total integer)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, app, pg_temp
AS $$
  SELECT a.id,
         (array_agg(p.display_name ORDER BY p.display_name))[1:4],
         count(*)::integer
    FROM unnest(p_ids) AS i(id)
    JOIN app.approvals a ON a.id = i.id AND a.status = 'pending' AND a.workspace_id = app.workspace_id()
         AND a.team_id = ANY ((SELECT app.readable_team_ids('read'))::uuid[])
         AND (a.channel_id IS NULL OR a.channel_id = ANY ((SELECT app.visible_channel_ids('read'))::uuid[]))
    CROSS JOIN LATERAL app.approvals_deciders(a.id) d
    JOIN app.people p ON p.id = d.o_person_id
   GROUP BY a.id
$$;

GRANT CREATE ON SCHEMA app TO manythreads_system;
ALTER FUNCTION app.approvals_waiting_for(uuid[]) OWNER TO manythreads_system;
REVOKE CREATE ON SCHEMA app FROM manythreads_system;
REVOKE ALL ON FUNCTION app.approvals_waiting_for(uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.approvals_waiting_for(uuid[]) TO manythreads_app, manythreads_system;

COMMENT ON FUNCTION app.approvals_waiting_for(uuid[]) IS 'For pending approvals of teams the caller can read: up to four names of the people who may decide each, and how many there are.';
