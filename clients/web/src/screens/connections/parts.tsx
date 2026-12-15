import type { ReactNode } from 'react';
import { Link } from 'react-router';
import type { Connection, ConnectionUse } from '@manythreads/shared';
import { Time, Toggle } from '../../components/ui';
import { botSettingsPath } from '../bots/botPaths';
import { STATE_TITLE, storedLine, usedByLine } from '../team/teamWords';
import { credentialLine, environmentLabel, kindLabel, stateLook } from './words';

/** One word for where a connection stands, with a shape as well as a colour. */
export function StateBadge({ connection }: { connection: Connection }) {
  const look = stateLook(connection);
  return (
    <span className={`cn-state ${look.tone}`} data-state={look.label} data-testid="connection-state" title={STATE_TITLE[look.label]}>
      <span aria-hidden="true">{look.glyph}</span> {look.label}
    </span>
  );
}

/** A connection as a row: its name, what it is, where it stands and what is stored. The actions are the page's. */
export function ConnectionRow({
  connection: c,
  busy,
  canSwitch,
  onSwitch,
  children,
  use,
  teamSlug,
}: {
  connection: Connection;
  busy: boolean;
  /** Shown only to someone who may change it. */
  canSwitch: boolean;
  onSwitch: (on: boolean) => void;
  children?: ReactNode;
  /** Who set it up, when it was last used and which bots name it (the team page; `undefined` while it loads or when the server cannot say). */
  use?: ConnectionUse | undefined;
  teamSlug?: string | undefined;
}) {
  const stuckOff = !c.hasCredentials;
  const hintId = `cn-stuck-${c.id}`;
  return (
    <li className="cn-row" data-connection={c.slug} data-testid="connection-row" aria-busy={busy || undefined}>
      <div className="cn-main">
        <div className="cn-title">
          <strong className="cn-name">{c.name}</strong>
        </div>
        <div className="cn-meta">
          <span>{kindLabel(c.kind)}</span>
          {canSwitch && stateLook(c).label !== 'Needs a credential' && stateLook(c).label !== 'Expired' ? null : <StateBadge connection={c} />}
          <span data-testid="connection-environment-tag">Environment: {environmentLabel(c.environment)}</span>
          {c.expiresAt ? (
            <span className={c.expired ? 'cn-warn' : undefined}>
              {c.expired ? 'Expired ' : 'Stops working '}
              <Time iso={c.expiresAt} />
            </span>
          ) : null}
        </div>
        <div className="cn-detail" data-testid="connection-credential-line">{credentialLine(c)}</div>
        {use && storedLine(use) !== '' ? <div className="cn-detail faint" data-testid="connection-stored-line">{storedLine(use)}</div> : null}
        {use ? (
          <div className="cn-detail" data-testid="connection-used-by">
            {use.bots.length === 0 ? (
              usedByLine([])
            ) : (
              <>
                Used by{' '}
                {use.bots.map((b, i) => (
                  <span key={b.slug}>
                    {i > 0 ? ', ' : ''}
                    {teamSlug ? <Link to={botSettingsPath(teamSlug, b.slug, 'capabilities')}>{b.name}</Link> : b.name}
                  </span>
                ))}
                .
              </>
            )}
          </div>
        ) : null}
        <div className="cn-detail faint">Short name <span className="mono">{c.slug}</span>, as a bot’s definition writes it.</div>
        {canSwitch && stuckOff ? <div className="cn-detail faint" id={hintId}>It cannot be switched on until a credential is stored. Use Add credential.</div> : null}
      </div>
      <div className="cn-actions">
        {canSwitch ? (
          <span className="cn-switch">
            <Toggle label={`Use ${c.name}`} checked={c.status === 'enabled'} busy={busy} locked={stuckOff && c.status !== 'enabled'} {...(stuckOff ? { describedBy: hintId } : {})} onChange={onSwitch} />
          </span>
        ) : null}
        {children}
      </div>
    </li>
  );
}
