import type { HttpRequest, HttpResponse } from '@manythreads/sdk';
import { errorBody, loadAuthenticated, type Ctx } from '../accounts.ts';
import { emitAudit } from '../audit.ts';

/**
 * Starts the session of a person whose proof is complete (password and, when they have one, the second step; or a passkey): ends the session the browser
 * presented, issues a new one, writes the audit line, and answers with the session. The same steps the password sign-in has always taken.
 */
export async function startSession(
  ctx: Ctx,
  req: HttpRequest,
  who: { workspaceId: string; personId: string },
  method: 'password' | 'passkey',
): Promise<HttpResponse> {
  const result = await ctx.identity.runAsSystem(
    async (tx) => {
      const previous = req.caller;
      if (previous?.sessionId && previous.personId) await ctx.identity.sessions.revoke(tx, { sessionId: previous.sessionId, personId: previous.personId });
      const issued = await ctx.identity.sessions.issue(tx, { workspaceId: who.workspaceId, personId: who.personId, device: req.headers['user-agent'] ?? null });
      await emitAudit(ctx, tx, {
        type: 'identity.session.signed_in',
        workspaceId: who.workspaceId,
        personId: who.personId,
        sessionId: issued.sessionId,
        method,
        ip: req.ip,
      });
      return { issued, view: await loadAuthenticated(tx, who.personId, issued.expiresAt) };
    },
    { workspaceId: who.workspaceId },
  );
  // A person with a password but no workspace membership: nothing to show them.
  if (!result.view) return { status: 403, body: errorBody('forbidden', 'This account has no access to a workspace.') };
  return { body: result.view, setSession: result.issued };
}
