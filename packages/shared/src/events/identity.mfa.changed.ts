import { z } from 'zod';
import { PersonId, WorkspaceId } from '../ids.ts';

/**
 * A person's second sign-in factor changed, or a second step failed (audit): an authenticator app or a passkey was added or removed, recovery codes were
 * made, or a wrong second-step answer was refused (`second_step_failed`; `locked` when it tripped the temporary lock). Never carries a code or a key.
 */
export const IdentityMfaChangedEvent = z.object({
  type: z.literal('identity.mfa.changed'),
  schemaVersion: z.literal(1),
  workspaceId: WorkspaceId,
  personId: PersonId,
  action: z.enum(['factor_added', 'factor_removed', 'recovery_codes_made', 'second_step_failed', 'locked']),
  /** The factor kind (`totp` or `passkey`) when the action names one. */
  kind: z.enum(['totp', 'passkey']).nullable(),
  ip: z.string().nullable(),
});
export type IdentityMfaChangedEvent = z.infer<typeof IdentityMfaChangedEvent>;
