import { useEffect, useState } from 'react';
import type { BridgeAccount, BridgeProvider, PutBridgeCredentialsRequest } from '@manythreads/shared';
import { PageHeader } from '../../components/PageHeader';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { StatusBadge } from '../../components/StatusBadge';
import { QueryView } from '../../components/states';
import { Alert, Field, Time, Toggle } from '../../components/ui';
import { useQuery } from '../../app/useQuery';
import '../../styles/bridges.css';
import { deleteBridgeAccount, fetchBridgeAccounts, saveBridgeAccount, saveBridgeCredentials, switchBridge } from './api';
import { appIdLabel, BUILT_PROVIDERS, firstToOpen, callbackUrl, consoleSteps, failureWords, LATER_PROVIDERS, listWords, missingSecrets, PROVIDER_LABEL, SETUP_PLAN, SETUP_SECRETS, setUpBlocker, STATUS_TONE, STATUS_WORDS, tokenLabel, whatItDoes } from './words';

/** Set to true when the admin page for chat apps is built (PLAN Bundle D, P16-09). */
export const ADMIN_CHAT_APPS_READY = true;

/**
 * `/settings/workspace/chat-apps`: per service a switch, the credentials and the health. Credentials go in once and are sealed: no page ever shows them again, only which are set.
 * Telegram needs the bot token from BotFather. WhatsApp needs the phone number id, the access token, the app secret and a verify word of the admin's choosing. Slack needs the bot token and the
 * signing secret. Teams needs the application id and the client secret of the Azure bot.
 */
export function AdminChatApps() {
  const q = useQuery('admin-chat-apps', fetchBridgeAccounts);
  return (
    <>
      <PageHeader title="Chat apps" description="Let people reach a bot from their phone, and join a public channel to an outside chat. Only people who linked their own account on My chat apps are ever heard." />
      <QueryView q={q}>{({ accounts }) => <ChatAppList accounts={accounts} onChanged={q.reload} />}</QueryView>
    </>
  );
}

function ChatAppList({ accounts, onChanged }: { accounts: BridgeAccount[]; onChanged: () => void }) {
  const [open, setOpen] = useState<BridgeProvider | null>(() => firstToOpen(accounts));
  return (
    <div className="br-list" data-testid="chat-apps-admin">
      {BUILT_PROVIDERS.map((p) => (
        <ProviderCard key={p} provider={p} account={accounts.find((a) => a.provider === p) ?? null} open={open === p} onToggle={() => setOpen(open === p ? null : p)} onChanged={onChanged} />
      ))}
      {LATER_PROVIDERS.map((p) => (
        <section key={p} className="block br-card later" aria-labelledby={`br-${p}`} data-testid={`chat-app-${p}`} data-state="later">
          <div className="br-head">
            <h2 className="bh" id={`br-${p}`}>{PROVIDER_LABEL[p]}</h2>
            <StatusBadge tone="off">Coming later</StatusBadge>
          </div>
          <p className="br-note">{whatItDoes(p)}</p>
        </section>
      ))}
    </div>
  );
}

function ProviderCard({ provider, account, open, onToggle, onChanged }: { provider: BridgeProvider; account: BridgeAccount | null; open: boolean; onToggle: () => void; onChanged: () => void }) {
  const label = PROVIDER_LABEL[provider];
  const [current, setCurrent] = useState<BridgeAccount | null>(account);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    if (!saved) return undefined;
    const t = setTimeout(() => setSaved(false), 2000);
    return () => clearTimeout(t);
  }, [saved]);
  const missing = current ? missingSecrets(provider, current.secretsSet) : [];
  // a reload from the parent brings a fresher account
  if (account !== null && current !== null && account !== current && account.id === current.id && JSON.stringify(account) !== JSON.stringify(current) && !busy) setCurrent(account);

  const run = async (work: () => Promise<{ account: BridgeAccount } | void>): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      const res = await work();
      if (res) setCurrent(res.account);
    } catch (e) {
      setError(failureWords(e, 'That could not be saved. Nothing changed.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="block br-card" aria-labelledby={`br-${provider}`} data-testid={`chat-app-${provider}`} data-state={current?.status ?? 'none'}>
      <div className="br-head">
        <h2 className="bh" id={`br-${provider}`}>{label}</h2>
        <span role="status" data-testid={`chat-app-${provider}-status`}>
          {current ? <StatusBadge tone={STATUS_TONE[current.status]}>{STATUS_WORDS[current.status]}</StatusBadge> : <StatusBadge tone="off">Not set up</StatusBadge>}
        </span>
        <button type="button" className="btn primary br-open" aria-expanded={open} aria-controls={`br-body-${provider}`} data-testid={`chat-app-${provider}-open`} onClick={onToggle}>
          {open ? 'Close' : current ? 'Manage' : 'Set up'}
          <span className="sr-only"> {label}</span>
        </button>
      </div>
      <p className="br-note">{whatItDoes(provider)}</p>
      {open ? (
      <div id={`br-body-${provider}`} className="br-body">
      {error ? <Alert>{error}</Alert> : null}
      {current === null ? (
        <SetUp
          provider={provider}
          busy={busy}
          onCreate={(displayName, externalAppId, creds) =>
            run(async () => {
              const made = await saveBridgeAccount(provider, { displayName, ...(externalAppId ? { externalAppId } : {}) });
              try {
                return await saveBridgeCredentials(provider, creds);
              } catch (e) {
                // the app exists now; show it, and say what is still missing
                setCurrent(made.account);
                throw new Error(`${label} was set up, but the credentials were not saved. ${failureWords(e, 'Paste them again below.')}`);
              }
            })
          }
        />
      ) : (
        <>
          {current.lastError ? <div className="br-problem" role="alert" data-testid={`chat-app-${provider}-error`}>{current.lastError}</div> : null}
          <Credentials provider={provider} account={current} busy={busy} missing={missing} onSave={(creds) => run(() => saveBridgeCredentials(provider, creds))} onId={(id) => run(() => saveBridgeAccount(provider, { displayName: current.displayName, externalAppId: id }))} />
          {consoleSteps(provider) ? (
            <div className="br-callback">
              <span className="br-label">{consoleSteps(provider)!.label}</span>
              <code className="mono" data-testid="chat-app-callback">{callbackUrl(current.callbackPath)}</code>
              <span className="br-note">{consoleSteps(provider)!.note}</span>
            </div>
          ) : null}
          <div className="br-switch">
            <Toggle checked={current.status === 'on'} busy={busy} disabled={current.status !== 'on' && missing.length > 0} label={`${label} is ${current.status === 'on' ? 'on' : 'off'}`} onChange={(on) => void run(async () => { const r = await switchBridge(provider, on); setSaved(true); return r; })} />
            <span data-testid={`chat-app-${provider}-switch-note`}>
              {current.status === 'on' ? `On${current.handle ? ` as ${current.handle}` : ''}` : missing.length > 0 ? `The switch works once ${listWords(missing)} ${missing.length === 1 ? 'is' : 'are'} saved.` : 'The credentials are in. Turn it on to start.'}
            </span>
            {saved ? <span role="status" className="faint br-saved">Saved</span> : null}
          </div>
          <dl className="br-facts" data-testid={`chat-app-${provider}-health`}>
            <div><dt>Linked people</dt><dd>{current.linkedPeople}</dd></div>
            <div><dt>Joined channels</dt><dd>{current.linkedChannels}</dd></div>
            <div><dt>Messages in / out</dt><dd>{current.inboundCount} / {current.outboundCount}</dd></div>
            <div><dt>From people not linked</dt><dd>{current.droppedCount}</dd></div>
            <div><dt>Last message</dt><dd>{current.lastInboundAt ?? current.lastOutboundAt ? <Time iso={(current.lastInboundAt ?? current.lastOutboundAt)!} /> : 'None yet'}</dd></div>
          </dl>
          <div className="br-actions">
            <button type="button" className="btn danger-quiet" onClick={() => setConfirmRemove(true)} disabled={busy} data-testid={`chat-app-${provider}-remove`}>Remove {label}</button>
          </div>
          {confirmRemove ? (
            <ConfirmDialog
              title={`Remove ${label}?`}
              confirmLabel="Remove"
              testId={`chat-app-${provider}-remove-dialog`}
              onCancel={() => setConfirmRemove(false)}
              onConfirm={async () => {
                await deleteBridgeAccount(provider);
                setConfirmRemove(false);
                setCurrent(null);
                onChanged();
              }}
            >
              <p>People will no longer be able to reach a bot through {label}, and channels joined to a {label} chat are unjoined. The saved credentials are deleted. This cannot be undone: to use {label} again you set it up from the start.</p>
            </ConfirmDialog>
          ) : null}
        </>
      )}
      </div>
      ) : null}
    </section>
  );
}

/** What this channel needs and the three steps of the page, so nobody has to guess what Set up leads to. */
function Plan({ provider, current }: { provider: BridgeProvider; current: 1 | 2 | 3 }) {
  const plan = SETUP_PLAN[provider];
  return (
    <div className="br-plan" data-testid={`chat-app-${provider}-plan`}>
      <div>
        <span className="br-label">What you need</span>
        <ul className="br-need">
          {plan.need.map((n) => <li key={n}>{n}</li>)}
        </ul>
      </div>
      <div>
        <span className="br-label">The steps</span>
        <ol className="br-steps">
          {plan.steps.map((n, i) => <li key={n} aria-current={i + 1 === current ? 'step' : undefined} className={i + 1 === current ? 'now' : ''}>{n}</li>)}
        </ol>
      </div>
    </div>
  );
}

function SetUp({ provider, busy, onCreate }: { provider: BridgeProvider; busy: boolean; onCreate: (displayName: string, externalAppId: string, creds: PutBridgeCredentialsRequest) => Promise<void> }) {
  const [name, setName] = useState(PROVIDER_LABEL[provider]);
  const [id, setId] = useState('');
  const [secrets, setSecrets] = useState<Record<string, string>>({});
  const appId = appIdLabel(provider);
  const blocker = setUpBlocker(provider, name, id, secrets);
  return (
    <form
      className="br-form"
      autoComplete="off"
      onSubmit={(e) => {
        e.preventDefault();
        if (blocker === null) void onCreate(name.trim(), id.trim(), secrets as PutBridgeCredentialsRequest);
      }}
    >
      <Plan provider={provider} current={1} />
      <div className="br-fields">
        {appId ? <Field label={appId.label} className="br-id" value={id} onChange={(e) => setId(e.target.value)} {...(appId.numeric ? { inputMode: 'numeric' as const } : {})} required hint={appId.hint} data-testid={`chat-app-${provider}-appid`} /> : null}
        {SETUP_SECRETS[provider].map((f, i) => (
          <Field key={f.key} label={f.label} type="password" autoComplete="new-password" className="br-id" value={secrets[f.key] ?? ''} onChange={(e) => setSecrets({ ...secrets, [f.key]: e.target.value })} required hint={f.hint} data-testid={i === 0 ? `chat-app-${provider}-token` : `chat-app-${provider}-${f.key}`} />
        ))}
        <Field label="Name" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} required hint="How it is shown to people who link their account. You can keep the suggestion." />
      </div>
      <div className="br-submit">
        <button type="submit" className="btn primary" disabled={busy || blocker !== null} aria-describedby={blocker ? `br-why-${provider}` : undefined} data-testid={`chat-app-${provider}-setup`}>{busy ? 'Setting up…' : `Set up ${PROVIDER_LABEL[provider]}`}</button>
        {blocker ? <span id={`br-why-${provider}`} className="br-why" data-testid={`chat-app-${provider}-why`}>{blocker}</span> : null}
      </div>
    </form>
  );
}

function Credentials({ provider, account, busy, missing, onSave, onId }: { provider: BridgeProvider; account: BridgeAccount; busy: boolean; missing: string[]; onSave: (c: PutBridgeCredentialsRequest) => Promise<void>; onId: (id: string) => Promise<void> }) {
  const [token, setToken] = useState('');
  const [secret, setSecret] = useState('');
  const [word, setWord] = useState('');
  const [id, setId] = useState('');
  const set = (name: 'bot_token' | 'app_secret' | 'inbound_secret' | 'signing_secret'): boolean => account.secretsSet.includes(name);
  const saved = (ok: boolean): string => (ok ? 'Saved. Paste a new one to replace it.' : 'Not saved yet.');
  const whatsapp = provider === 'whatsapp';
  const slack = provider === 'slack';
  const dirty = token !== '' || secret !== '' || word !== '';
  const rest = missing.filter((m) => !pasted(m, { token, secret, word }));
  const why = !dirty
    ? missing.length > 0 ? `Nothing to save yet. Still needed: ${listWords(missing)}.` : 'No changes. Paste a new value to replace a saved one.'
    : rest.length > 0 ? `Still needed after this: ${listWords(rest)}.` : '';
  return (
    <form
      className="br-form"
      autoComplete="off"
      onSubmit={(e) => {
        e.preventDefault();
        const creds: PutBridgeCredentialsRequest = {
          ...(token ? { botToken: token } : {}),
          ...(whatsapp && secret ? { appSecret: secret } : {}),
          ...(whatsapp && word ? { inboundSecret: word } : {}),
          ...(slack && secret ? { signingSecret: secret } : {}),
        };
        void onSave(creds).then(() => {
          setToken('');
          setSecret('');
          setWord('');
        });
      }}
    >
      {missing.length > 0 ? <Plan provider={provider} current={1} /> : null}
      {whatsapp ? (
        <Field label="Phone number id" className="br-id" value={id} placeholder={account.handle ? `Set (${account.handle})` : 'Not saved yet'} onChange={(e) => setId(e.target.value)} inputMode="numeric" hint={<><span>Save it before the access token.</span> <button type="button" className="btn s" disabled={busy || id.trim() === ''} onClick={() => void onId(id.trim()).then(() => setId(''))}>Save the number id</button></>} />
      ) : null}
      <Field
        label={tokenLabel(provider)}
        type="password"
        autoComplete="new-password"
        className="br-id"
        value={token}
        onChange={(e) => setToken(e.target.value)}
        hint={`${saved(set('bot_token'))}${provider === 'telegram' ? ' From BotFather, it looks like 123456789:ABC…' : ''}${slack ? ' Under OAuth & Permissions in your Slack app; it starts with xoxb-.' : ''}${provider === 'teams' ? ' The secret value of your Azure bot’s app registration.' : ''}`}
        data-testid={`chat-app-${provider}-token`}
      />
      {whatsapp ? <Field label="App secret" type="password" autoComplete="new-password" className="br-id" value={secret} onChange={(e) => setSecret(e.target.value)} hint={saved(set('app_secret'))} /> : null}
      {slack ? <Field label="Signing secret" type="password" autoComplete="new-password" className="br-id" value={secret} onChange={(e) => setSecret(e.target.value)} hint={`${saved(set('signing_secret'))} Under Basic Information in your Slack app.`} data-testid="chat-app-slack-signing" /> : null}
      {whatsapp ? <Field label="Verify word" type="password" autoComplete="new-password" className="br-id" value={word} onChange={(e) => setWord(e.target.value)} hint={`${saved(set('inbound_secret'))} Any word you choose; you type the same one in the Meta console.`} /> : null}
      <p className="br-note">Saving new credentials turns the app off until you turn it on again.</p>
      <div className="br-submit">
        <button type="submit" className="btn primary" disabled={busy || !dirty} aria-describedby={`br-save-why-${provider}`} data-testid={`chat-app-${provider}-save`}>{busy ? 'Saving…' : 'Save credentials'}</button>
        <span id={`br-save-why-${provider}`} className="br-why" data-testid={`chat-app-${provider}-save-why`}>
          {why}
        </span>
      </div>
    </form>
  );
}

/** True when the form already holds a value for the named credential (so it is not "still needed after this"). */
function pasted(label: string, v: { token: string; secret: string; word: string }): boolean {
  if (label === 'Verify word') return v.word !== '';
  if (label === 'App secret' || label === 'Signing secret') return v.secret !== '';
  return v.token !== '';
}
