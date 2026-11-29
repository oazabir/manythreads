import type { ActorId, TeamId } from '@manythreads/shared';
import { CapabilityGrant } from '@manythreads/shared';
import { toCapabilityGrant, type CapabilityGrantRow } from '../db/mappers/capability-grants.ts';
import { withSystem, type Tx } from '../db/with-actor.ts';
import type { CapabilityRegistry } from './registry.ts';

export interface GrantLookup {
  needsApproval: boolean;
  constraints: Record<string, unknown>;
}

/** Where the broker finds a bot's allowlist entry. */
export interface GrantSource {
  find(actorId: ActorId, capability: string): Promise<GrantLookup | undefined>;
  /**
   * All of one actor's entries, read once, as a source that answers `find` for that actor from memory: for a caller that asks about many
   * capabilities at one moment (a tool listing). It is a picture of that moment: use it for one answer and drop it.
   */
  snapshot?(actorId: ActorId): Promise<GrantSource>;
}

/**
 * Reads `app.capability_grants` as the system actor. A grant may name a whole namespace (`messages.*`, which BOT.md
 * allows and the loader compiles as written): the exact grant wins, the namespace one answers for every verb under it.
 * A destructive verb never gets this far — the broker refuses it before the allowlist is consulted — so `files.*` grants
 * `files.write` without ever granting `files.delete`.
 */
export function createDbGrantSource(options: { pool?: import('pg').Pool } = {}): GrantSource {
  const system = options.pool ? { pool: options.pool } : {};
  const lookup = (row: CapabilityGrantRow): GrantLookup => {
    const grant = toCapabilityGrant(row);
    return { needsApproval: grant.needsApproval, constraints: grant.constraints };
  };
  return {
    find: (actorId, capability) =>
      withSystem(async (tx) => {
        const res = await tx.query<CapabilityGrantRow & Record<string, unknown>>(
          `SELECT * FROM app.capability_grants
            WHERE actor_id = $1 AND (capability = $2 OR capability = split_part($2, '.', 1) || '.*')
            ORDER BY (capability = $2) DESC
            LIMIT 1`,
          [actorId, capability],
        );
        const row = res.rows[0];
        return row ? lookup(row) : undefined;
      }, system),

    async snapshot(actorId) {
      const rows = await withSystem(
        async (tx) =>
          (await tx.query<CapabilityGrantRow & Record<string, unknown>>('SELECT * FROM app.capability_grants WHERE actor_id = $1', [actorId])).rows,
        system,
      );
      const byName = new Map(rows.map((row) => [row.capability, row]));
      return {
        find: (asked, capability) => {
          if (asked !== actorId) return Promise.reject(new Error('this grant snapshot is of another actor'));
          // the same order as the query of `find`: the exact entry, else the namespace's (`split_part(capability, '.', 1) || '.*'`)
          const row = byName.get(capability) ?? byName.get(`${capability.split('.')[0]}.*`);
          return Promise.resolve(row ? lookup(row) : undefined);
        },
      };
    },
  };
}

export interface NewGrant {
  teamId: TeamId;
  actorId: ActorId;
  capability: string;
  needsApproval?: boolean;
  constraints?: Record<string, unknown>;
}

/**
 * Compile one allowlist entry into `app.capability_grants`. Rejects destructive and unknown capabilities
 * before touching the database. Needs a system-actor transaction (the table's write policies).
 */
export async function createGrant(tx: Tx, registry: CapabilityRegistry, grant: NewGrant): Promise<CapabilityGrant> {
  registry.assertGrantable([grant.capability]);
  const res = await tx.query<CapabilityGrantRow & Record<string, unknown>>(
    `INSERT INTO app.capability_grants (team_id, actor_id, capability, needs_approval, constraints)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (actor_id, capability) DO UPDATE
       SET needs_approval = EXCLUDED.needs_approval, constraints = EXCLUDED.constraints
     RETURNING *`,
    [grant.teamId, grant.actorId, grant.capability, grant.needsApproval ?? false, JSON.stringify(grant.constraints ?? {})],
  );
  const row = res.rows[0];
  if (!row) throw new Error('capability grant insert returned no row');
  return toCapabilityGrant(row);
}
