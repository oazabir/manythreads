-- approvals 0010 (P42-01): who may decide an approval, as a list of people. Forward-only: never edit once applied.
--
-- `approvals_block_reasons` answers for the CALLER ("may I decide these?"). To tell the people who may, the notifications plugin needs the same rule for everyone at once, from
-- the system role: this function. It is the rule of `approvals_block_reasons` (0009) read for each person instead of for the caller:
--   * a person with a seat in the workspace who is not a guest, who reads the approval's team (a member of it, or an owner or admin) and its channel (`channel_audience`);
--   * named in the scope (`people`), holding a role it names (`roles`), or a lead of the team / an owner / an admin when the scope says `leads`;
--   * the person who asked, only for a bot's own question (`source = 'agent'`) that did not name its deciders (`named`); never for any other source;
--   * never a person the scope excludes (an earlier step of the same chain).
-- It answers only for an approval that is still pending, and returns the channel and thread the question was asked in (both null for one asked outside a conversation).

CREATE FUNCTION app.approvals_deciders(p_approval_id uuid) RETURNS TABLE (o_person_id uuid, o_workspace_id uuid, o_channel_id uuid, o_thread_root_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, app, pg_temp
AS $$
  SELECT p.id, a.workspace_id, a.channel_id, a.thread_root_id
    FROM app.approvals a
    JOIN app.people p ON p.workspace_id = a.workspace_id AND p.status = 'active'
    JOIN app.workspace_members wm ON wm.workspace_id = a.workspace_id AND wm.person_id = p.id AND wm.role <> 'guest'
    JOIN app.actors k ON k.workspace_id = a.workspace_id AND k.kind = 'person' AND k.ref_id = p.id
   WHERE a.id = p_approval_id
     AND a.status = 'pending' AND a.expires_at > now()
     AND (wm.role IN ('owner', 'admin') OR EXISTS (SELECT 1 FROM app.team_members tm WHERE tm.team_id = a.team_id AND tm.actor_id = k.id AND tm.workspace_id = a.workspace_id))
     AND (a.channel_id IS NULL OR p.id IN (SELECT ca.person_id FROM app.channel_audience(a.channel_id) ca))
     AND k.id::text NOT IN (SELECT jsonb_array_elements_text(coalesce(a.approver_scope -> 'exclude', '[]'::jsonb)))
     AND (a.requester_id <> k.id OR a.source = 'agent')
     AND (
          (a.requester_id = k.id AND NOT coalesce((a.approver_scope ->> 'named')::boolean, false))
       OR p.id::text IN (SELECT jsonb_array_elements_text(a.approver_scope -> 'people'))
       OR EXISTS (SELECT 1 FROM app.role_members rm JOIN app.roles r ON r.id = rm.role_id
                   WHERE rm.person_id = p.id AND rm.workspace_id = a.workspace_id AND r.workspace_id = a.workspace_id
                     AND r.name IN (SELECT jsonb_array_elements_text(a.approver_scope -> 'roles')))
       OR (coalesce((a.approver_scope ->> 'leads')::boolean, false)
           AND (wm.role IN ('owner', 'admin') OR EXISTS (SELECT 1 FROM app.team_members tm WHERE tm.team_id = a.team_id AND tm.actor_id = k.id AND tm.workspace_id = a.workspace_id AND tm.role = 'lead')))
     )
$$;

GRANT CREATE ON SCHEMA app TO manythreads_system;
ALTER FUNCTION app.approvals_deciders(uuid) OWNER TO manythreads_system;
REVOKE CREATE ON SCHEMA app FROM manythreads_system;
REVOKE ALL ON FUNCTION app.approvals_deciders(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.approvals_deciders(uuid) TO manythreads_system;
