import { useId, useState, type FormEvent } from 'react';
import type { CreateOidcProviderRequest, OidcProvider, OidcProviderKind, OidcTestResult, WorkspaceSettings } from '@manythreads/shared';
import { isApiError } from '../api/client';
import {
  createOidcProvider,
  deleteOidcProvider,
  disableOidcProvider,
  enableOidcProvider,
  fetchOidcProviders,
  fetchWorkspace,
  testOidcProvider,
  updateOidcProvider,
  updateWorkspace,
} from '../api/endpoints';
import { useSessionState } from '../app/session';
import { useQuery } from '../app/useQuery';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { Dialog } from '../components/Dialog';
import { EmptyState } from '../components/EmptyState';
import { PageHeader } from '../components/PageHeader';
import { Callout, StatusBadge } from '../components/StatusBadge';
import { QueryView } from '../components/states';
import { Alert, Field } from '../components/ui';
import { formatStamp } from '../components/when';
import { AddIcon, CopyTextIcon, SettingsSignInIcon } from '../shell/icons';
import { SwitchRow, useSavedNote } from './peopleParts';
import { DOMAIN_HINTS, KIND_BLURBS, KIND_TITLES, SETUP_STEPS, activeDomains, openProviders, providerState, splitDomains } from './signInWords';

const KINDS: readonly OidcProviderKind[] = ['google', 'microsoft', 'oidc'];
const failure = (e: unknown, fallback = 'Something went wrong. Try again.'): string => (isApiError(e) ? e.message : fallback);

/** The address every provider must be told to send people back to, with a button that copies it. */
function CallbackUrl({ url }: { url: string }) {
  const [copied, setCopied] = useState(false);
  const copy = (): void => {
    void navigator.clipboard.writeText(url).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  };
  return (
    <div className="si-callback" data-testid="callback-url">
      <div className="si-callback-label">Redirect URL: paste this into your provider as an allowed redirect</div>
      <div className="si-callback-row">
        <code className="si-callback-url wrap-any">{url}</code>
        <button type="button" className="btn s" onClick={copy}><CopyTextIcon size={14} /> {copied ? 'Copied' : 'Copy'}</button>
      </div>
    </div>
  );
}

/**
 * Add a provider, or edit one. The secret is write-only: the field is empty and only says whether one is stored (`hasSecret`). A provider whose discovery
 * fails is saved switched off, and the dialog stays open with the reason.
 */
function ProviderDialog({ initial, callbackUrl, onClose, onChanged }: { initial: OidcProvider | undefined; callbackUrl: string; onClose: () => void; onChanged: () => void }) {
  const formId = useId();
  const [kind, setKind] = useState<OidcProviderKind>(initial?.kind ?? 'google');
  const [p, setP] = useState<OidcProvider | undefined>(initial);
  const [secret, setSecret] = useState('');
  const [domains, setDomains] = useState((initial?.allowedDomains ?? []).join(', '));
  const [clientId, setClientId] = useState(initial?.clientId ?? '');
  const [tenantId, setTenantId] = useState(initial?.tenantId ?? '');
  const [issuer, setIssuer] = useState(initial && initial.kind === 'oidc' ? initial.issuer : '');
  const [result, setResult] = useState<OidcTestResult | null>(initial?.lastTest ?? null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const title = KIND_TITLES[kind];

  async function guard(fn: () => Promise<void>): Promise<void> {
    setError(null);
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      setError(failure(e));
    } finally {
      setBusy(false);
    }
  }

  async function save(): Promise<OidcProvider> {
    if (p) {
      const res = await updateOidcProvider(p.id, {
        clientId,
        allowedDomains: splitDomains(domains),
        ...(secret === '' ? {} : { clientSecret: secret }),
        ...(kind === 'microsoft' ? { tenantId } : {}),
        ...(kind === 'oidc' ? { issuer } : {}),
      });
      setP(res.provider);
      setResult(res.provider.lastTest);
      setSecret('');
      onChanged();
      return res.provider;
    }
    const base = { clientId, clientSecret: secret, allowedDomains: splitDomains(domains), enabled: true };
    const body: CreateOidcProviderRequest =
      kind === 'google' ? { kind, ...base }
      : kind === 'microsoft' ? { kind, ...base, tenantId }
      : { kind, ...base, issuer };
    const res = await createOidcProvider(body);
    setP(res.provider);
    setResult(res.provider.lastTest);
    setSecret('');
    onChanged();
    return res.provider;
  }

  const onSubmit = (e: FormEvent): void => {
    e.preventDefault();
    void guard(async () => {
      const saved = await save();
      // a provider that came out switched off with a reason stays open, so the reason is read before the dialog goes away
      if (saved.enabled || !saved.disabledReason) onClose();
    });
  };

  const onTest = (): void => {
    void guard(async () => {
      const saved = await save();
      const res = await testOidcProvider(saved.id);
      setP(res.provider);
      setResult(res.result);
      onChanged();
    });
  };

  const needsSecret = !p?.hasSecret;
  const stored = p?.hasSecret === true;
  return (
    <Dialog
      title={p ? `Edit ${title}` : 'Add a sign-in provider'}
      onClose={onClose}
      wide
      testId="provider-dialog"
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>{p && result?.ok === false ? 'Close' : 'Cancel'}</button>
          {p ? <button type="button" className="btn" disabled={busy} onClick={onTest}>Test connection</button> : null}
          <button type="submit" form={formId} className="btn primary" disabled={busy} data-testid="provider-save">{p ? 'Save' : 'Save and turn on'}</button>
        </>
      }
    >
      <form id={formId} className="si-form" onSubmit={onSubmit} aria-label={title} data-landmark={`provider-${kind}`} noValidate>
        {p ? null : (
          <fieldset className="si-kinds">
            <legend>Provider</legend>
            {KINDS.map((k) => (
              <label key={k} className={`si-kind ${kind === k ? 'on' : ''}`}>
                <input type="radio" name="provider-kind" value={k} checked={kind === k} onChange={() => setKind(k)} />
                <span><b>{KIND_TITLES[k]}</b><span className="si-kind-d">{KIND_BLURBS[k]}</span></span>
              </label>
            ))}
          </fieldset>
        )}
        <CallbackUrl url={p?.callbackUrl ?? callbackUrl} />
        <details className="si-help">
          <summary>How do I get these values?</summary>
          <ol>{SETUP_STEPS[kind].map((s) => <li key={s}>{s}</li>)}</ol>
        </details>
        {kind === 'microsoft' ? <Field label="Tenant ID" value={tenantId} onChange={(e) => setTenantId(e.target.value)} hint="Directory (tenant) ID: a code like 0a1b2c3d-… from the Overview page of your app registration." autoComplete="off" /> : null}
        {kind === 'oidc' ? <Field label="Issuer URL" value={issuer} onChange={(e) => setIssuer(e.target.value)} placeholder="https://" hint="Must start with https." autoComplete="off" /> : null}
        <Field label="Client ID" value={clientId} onChange={(e) => setClientId(e.target.value)} hint="Also called the application ID." autoComplete="off" />
        <Field
          label="Client secret"
          type="password"
          value={secret}
          onChange={(e) => setSecret(e.target.value)}
          placeholder={stored ? '●●●● stored, type to replace' : undefined}
          hint={needsSecret ? 'Stored encrypted. It is never shown again.' : 'A secret is stored encrypted. Leave this empty to keep it, or type a new one to replace it.'}
          autoComplete="new-password"
        />
        <Field label="Allowed domains" value={domains} onChange={(e) => setDomains(e.target.value)} placeholder="kahf.co, kahf.example" hint={`${DOMAIN_HINTS[kind]} Separate several with commas.`} />
        {p && !p.enabled && p.disabledReason ? <Alert>Saved, but switched off. {p.disabledReason}</Alert> : null}
        {result ? (
          result.ok
            ? <div className="test ok" role="status">{result.message} Checked {formatStamp(result.checkedAt)}.</div>
            : p?.disabledReason ? null : <Alert>{result.message}</Alert>
        ) : null}
        {error ? <Alert>{error}</Alert> : null}
      </form>
    </Dialog>
  );
}

function ProviderRow({ p, busy, onEdit, onToggle, onRemove }: { p: OidcProvider; busy: boolean; onEdit: () => void; onToggle: () => void; onRemove: () => void }) {
  const st = providerState(p);
  return (
    <li className="si-row" data-testid="provider-row" data-landmark={`provider-${p.kind}`}>
      <div className="si-row-main">
        <div className="si-row-name">
          <b>{p.label}</b> <span className="faint">{KIND_TITLES[p.kind]}</span>
          <StatusBadge tone={st.tone} testId="provider-status">{st.word}</StatusBadge>
        </div>
        <div className="d">{p.allowedDomains.length > 0 ? `Domains: ${p.allowedDomains.join(', ')}` : 'No domain limit'}{p.lastTest ? `. Last checked ${formatStamp(p.lastTest.checkedAt)}` : ''}</div>
        {st.reason ? <div className="si-reason" role="note">{st.reason}</div> : null}
      </div>
      <div className="si-row-act">
        <button type="button" className="btn s" disabled={busy} aria-label={`Edit ${p.label}`} onClick={onEdit}>Edit</button>
        <button type="button" className="btn s" disabled={busy} aria-label={`${p.enabled ? 'Turn off' : 'Turn on'} ${p.label}`} onClick={onToggle}>{p.enabled ? 'Turn off' : 'Turn on'}</button>
        <button type="button" className="btn s danger-quiet" disabled={busy} aria-label={`Remove ${p.label}`} onClick={onRemove}>Remove</button>
      </div>
    </li>
  );
}

type Flags = Pick<WorkspaceSettings, 'passwordForMembers' | 'mfaRequired' | 'selfSignup'>;

export function SignInMethods() {
  const q = useQuery('signin-page', async () => {
    const [list, ws] = await Promise.all([fetchOidcProviders(), fetchWorkspace()]);
    return { providers: list.providers, callbackUrl: list.callbackUrl ?? `${window.location.origin}/api/auth/oidc/callback`, workspace: ws.workspace };
  });
  const { refresh } = useSessionState();
  const [flags, setFlags] = useState<Partial<Flags>>({});
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<OidcProvider | null>(null);
  const [removing, setRemoving] = useState<OidcProvider | null>(null);
  const [confirmMfa, setConfirmMfa] = useState(false);
  const [rowBusy, setRowBusy] = useState(false);
  const [rowError, setRowError] = useState<string | null>(null);
  const [flagBusy, setFlagBusy] = useState<keyof Flags | null>(null);
  const [flagError, setFlagError] = useState<{ key: keyof Flags; text: string } | null>(null);
  const pwNote = useSavedNote();
  const mfaNote = useSavedNote();
  const joinNote = useSavedNote();
  const notes = { passwordForMembers: pwNote, mfaRequired: mfaNote, selfSignup: joinNote };

  async function setFlag(key: keyof Flags, value: boolean): Promise<void> {
    setFlagError(null);
    setFlagBusy(key);
    try {
      const { workspace } = await updateWorkspace({ [key]: value });
      setFlags((f) => ({ ...f, [key]: workspace[key] }));
      notes[key].flash();
    } catch (e) {
      setFlagError({ key, text: failure(e) });
      throw e;
    } finally {
      setFlagBusy(null);
    }
  }

  async function rowAction(fn: () => Promise<unknown>): Promise<void> {
    setRowError(null);
    setRowBusy(true);
    try {
      await fn();
      q.reload();
    } catch (e) {
      setRowError(failure(e));
    } finally {
      setRowBusy(false);
    }
  }

  return (
    <div className="signin-methods si-page" data-landmark="signin-methods">
      <PageHeader title="Sign-in" />
      <p className="lede" data-landmark="lede">How people sign in and who may join. Switches on this page save as soon as you change them; a provider has its own Save button.</p>
      <QueryView q={q}>
        {({ providers, callbackUrl, workspace }) => {
          const on: Flags = { passwordForMembers: flags.passwordForMembers ?? workspace.passwordForMembers, mfaRequired: flags.mfaRequired ?? workspace.mfaRequired, selfSignup: flags.selfSignup ?? workspace.selfSignup };
          const anyOn = providers.some((p) => p.enabled);
          const domains = activeDomains(providers);
          const open = openProviders(providers);
          const flagAlert = (key: keyof Flags) => (flagError?.key === key ? <Alert>{flagError.text}</Alert> : null);
          return (
            <>
              <section className="block si-block" aria-labelledby="si-sso" id="signin-sso" data-landmark="presets">
                <div className="si-head">
                  <h2 className="bh" id="si-sso">Single sign-on</h2>
                  <button type="button" className="btn primary s" data-testid="add-provider" onClick={() => setAdding(true)}><AddIcon size={14} /> Add provider</button>
                </div>
                {rowError ? <div className="si-pad"><Alert>{rowError}</Alert></div> : null}
                {providers.length === 0 ? (
                  <EmptyState title="No single sign-on providers yet" icon={SettingsSignInIcon}>
                    <p>Let people sign in with Google, Microsoft or another OpenID Connect provider such as Okta, Auth0, Keycloak or Authentik. Add one to get the redirect URL to register with it.</p>
                  </EmptyState>
                ) : (
                  <ul className="rows si-list">
                    {providers.map((p) => (
                      <ProviderRow
                        key={p.id}
                        p={p}
                        busy={rowBusy}
                        onEdit={() => setEditing(p)}
                        onToggle={() => void rowAction(() => (p.enabled ? disableOidcProvider(p.id) : enableOidcProvider(p.id)))}
                        onRemove={() => setRemoving(p)}
                      />
                    ))}
                  </ul>
                )}
              </section>

              <section className="block si-block" aria-labelledby="si-join" data-landmark="signin-join">
                <h2 className="bh" id="si-join">Who can join</h2>
                <ul className="rows">
                  <SwitchRow
                    id="si-signup"
                    title="Let people create their own account"
                    description={domains.length > 0
                      ? <>People who sign in with single sign-on at one of these domains get an account without an invitation: <b>{domains.join(', ')}</b>.</>
                      : 'People who sign in with single sign-on get an account without an invitation, when their address is allowed by the provider.'}
                    checked={on.selfSignup}
                    disabled={flagBusy === 'selfSignup' || (!on.selfSignup && !anyOn)}
                    saved={joinNote.saved}
                    onChange={(v) => void setFlag('selfSignup', v).catch(() => undefined)}
                    reason={!on.selfSignup && !anyOn ? <>Needs a single sign-on provider that is on. <button type="button" className="linkish" onClick={() => setAdding(true)}>Add a provider</button> first.</> : null}
                  />
                </ul>
                <div className="si-pad">
                  {flagAlert('selfSignup')}
                  {on.selfSignup && open.length > 0 ? (
                    <Callout tone="warn" title="Anyone at these providers can get an account">
                      {open.join(', ')} {open.length === 1 ? 'has' : 'have'} no domain limit, so anyone who can sign in there is let in. Add allowed domains to the provider to narrow it.
                    </Callout>
                  ) : null}
                </div>
              </section>

              <section className="block si-block" aria-labelledby="prov-password" data-landmark="provider-password">
                <h2 className="bh" id="prov-password">Username and password</h2>
                <ul className="rows">
                  <SwitchRow
                    id="si-password"
                    title="Members can sign in with a password"
                    description="Admins and owners always can, so a provider that breaks never locks everyone out. Turning this off sends members to single sign-on."
                    checked={on.passwordForMembers}
                    disabled={flagBusy === 'passwordForMembers'}
                    saved={pwNote.saved}
                    onChange={(v) => void setFlag('passwordForMembers', v).catch(() => undefined)}
                  />
                </ul>
                <div className="si-pad">
                  {flagAlert('passwordForMembers')}
                  <p className="si-policy">Password rule: at least 8 characters.</p>
                </div>
              </section>

              <section className="block si-block" aria-labelledby="prov-mfa" data-landmark="provider-mfa">
                <h2 className="bh" id="prov-mfa">Two-factor authentication</h2>
                <ul className="rows">
                  <SwitchRow
                    id="si-mfa"
                    title="Require two-factor authentication"
                    description="Everyone who signs in with a password needs an authenticator app or a passkey as a second step. People who sign in with single sign-on keep the second step of their provider."
                    checked={on.mfaRequired}
                    switchLabel="Require two-factor authentication for everyone"
                    testId="mfa-required-toggle"
                    busy={flagBusy === 'mfaRequired'}
                    saved={mfaNote.saved}
                    onChange={(v) => (v ? setConfirmMfa(true) : void setFlag('mfaRequired', false).catch(() => undefined))}
                  />
                </ul>
                <div className="si-pad">{flagAlert('mfaRequired')}</div>
              </section>

              {adding ? <ProviderDialog initial={undefined} callbackUrl={callbackUrl} onClose={() => setAdding(false)} onChanged={q.reload} /> : null}
              {editing ? <ProviderDialog initial={editing} callbackUrl={callbackUrl} onClose={() => setEditing(null)} onChanged={q.reload} /> : null}
              {removing ? (
                <ConfirmDialog
                  title={`Remove ${removing.label}?`}
                  confirmLabel="Remove provider"
                  testId="remove-provider-dialog"
                  onCancel={() => setRemoving(null)}
                  onConfirm={async () => {
                    await deleteOidcProvider(removing.id);
                    setRemoving(null);
                    q.reload();
                  }}
                >
                  <p>People who sign in through {removing.label} will not be able to sign in that way any more. Their accounts stay. You can add the provider again later, but its client secret has to be typed in again.</p>
                </ConfirmDialog>
              ) : null}
              {confirmMfa ? (
                <ConfirmDialog
                  title="Require two-factor authentication?"
                  confirmLabel="Require two-factor authentication"
                  danger={false}
                  testId="mfa-confirm-dialog"
                  onCancel={() => setConfirmMfa(false)}
                  onConfirm={async () => {
                    await setFlag('mfaRequired', true);
                    setConfirmMfa(false);
                    // the session now says a second step is missing, so a person without one is taken to the setup page at once
                    refresh();
                  }}
                >
                  <p>Everyone who signs in with a password will need an authenticator app or a passkey. People without one can still sign in, but they see only the page to set one up until they have.</p>
                  <p><b>That includes you.</b> If you have no second step yet, you will be taken to the setup page as soon as you confirm.</p>
                </ConfirmDialog>
              ) : null}
            </>
          );
        }}
      </QueryView>
    </div>
  );
}
