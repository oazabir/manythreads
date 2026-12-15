import { useId, useState } from 'react';
import type { BotRunner, PodNetworkRunner, RunnerPlacement } from '@manythreads/shared';
import { hasPodNetworkChoice, hasSignInScopeChoice } from '@manythreads/shared';
import { Callout, DangerZone, StatusBadge, type StatusTone } from '../../../components/StatusBadge';
import { Toggle } from '../../../components/ui';
import { ago } from '../../../components/when';
import { hasAgentSignin, isPerTeam, scopeLine } from './agent-auth';
import {
  cannotBeDefault,
  cannotSwitchOff,
  countBots,
  describeGateway,
  describeTeams,
  FULL_ACCESS_WORDS,
  hasFullAccessChoice,
  hasNoTeams,
  hasNodeChoice,
  isSigninKind,
  placementLine,
  runnerKindWords,
  SERVER_SHARED_SIGNIN_WARNING,
  SHARED_SIGNIN_NOTE,
  sharesSignin,
  stateLook,
  warnsServerSignin,
} from './commands';
import { networkLine } from './pod-network';

/*
 * One runner of Workspace → Runners (P56-01). The row is a summary an admin reads at a glance: the name, the kind, a state mark with how long ago it was checked, the teams,
 * how many bots run on it, and a "Default" badge. Everything else (the on/off switch, Test, Teams, Sign-in, Who signs in, Full access, Network, Machine, Change, and Delete) is in
 * one panel that the Manage button opens under the row, so a row no longer carries nine buttons. The panel stays in the row (not a pop-up), so a pop-up that one of its
 * buttons opens is the only dialog on the screen.
 */

/** A runner state's mark: the page's one badge, the word the state has always had. */
const TONES: Record<ReturnType<typeof stateLook>['tone'], StatusTone> = { ok: 'ok', warn: 'warn', bad: 'bad', idle: 'off' };

/** "checked 3 minutes ago", or nothing for a switched-off runner (a runner that is off is not looked at) and "not checked yet" for one never looked at. */
export function checkedWords(r: Pick<BotRunner, 'status' | 'lastCheckedAt'>, now: number = Date.now()): string | null {
  if (r.status === 'off') return null;
  if (r.lastCheckedAt === null) return 'not checked yet';
  return `checked ${ago(r.lastCheckedAt, now)}`;
}

/** A check older than this no longer says the runner is ready now. */
const STALE_MS = 24 * 60 * 60 * 1000;

/**
 * The state mark of a row. A runner whose state is "ready" but whose last check is more than a day old shows a warning, "Not checked recently", so the row never says Ready
 * beside a date from last month. The real state stays in the badge's title. Any other state is shown as it is.
 */
export function stateMark(r: Pick<BotRunner, 'status' | 'lastCheckedAt'>, now: number = Date.now()): { tone: StatusTone; label: string; title?: string } {
  const look = stateLook(r.status);
  const stale = look.tone === 'ok' && r.lastCheckedAt !== null && now - Date.parse(r.lastCheckedAt) > STALE_MS;
  if (stale) return { tone: 'warn', label: 'Not checked recently', title: `Last state seen: ${look.label}. Press Manage, then Test, to check it now.` };
  return { tone: TONES[look.tone], label: look.label };
}

export function RunnerRow({
  runner: r,
  placement,
  busy,
  network,
  onTest,
  onEdit,
  onTeams,
  onNode,
  onNetwork,
  onFullAccess,
  onSignin,
  onScope,
  onDelete,
  onSwitch,
  onDefault,
}: {
  runner: BotRunner;
  placement: RunnerPlacement | null;
  busy: boolean;
  network: PodNetworkRunner | null;
  onTest: () => void;
  onEdit: () => void;
  onTeams: () => void;
  onNode: () => void;
  onNetwork: () => void;
  onFullAccess: () => void;
  onSignin: () => void;
  onScope: () => void;
  onDelete: () => void;
  onSwitch: (on: boolean) => void;
  onDefault: () => void;
}) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const noDefault = r.isDefault ? null : cannotBeDefault(r);
  const stuckOn = cannotSwitchOff(r);
  const stuckId = `rn-stuck-${r.id}`;
  const gateway = describeGateway(r);
  const where = hasNodeChoice(r) ? placementLine(r.node, placement) : null;
  const mark = stateMark(r);
  const checked = checkedWords(r);

  return (
    <li className={`rn-row ${open ? 'open' : ''}`} data-runner={r.name} data-testid="runner-row" aria-busy={busy || undefined}>
      <div className="rn-main">
        <div className="rn-title">
          <strong className="rn-label">{r.label}</strong>
          <span className="faint rn-slug">{r.name}</span>
          {r.isDefault ? <StatusBadge tone="info" testId="runner-default-badge">Default</StatusBadge> : null}
        </div>
        <div className="rn-meta">
          <span>{runnerKindWords(r)}</span>
          <span data-testid="runner-state" data-state={r.status}>
            <StatusBadge tone={mark.tone} title={mark.title}>{mark.label}</StatusBadge>
          </span>
          {checked ? <span className="faint" data-testid="runner-checked">{checked}</span> : null}
          {r.fullAccess ? <StatusBadge tone="warn" testId="runner-full-access-badge">{FULL_ACCESS_WORDS.badge}</StatusBadge> : null}
          <span data-testid="runner-teams" className={hasNoTeams(r) ? 'rn-warn' : undefined}>{hasNoTeams(r) ? 'No team can use it yet' : `Teams: ${describeTeams(r)}`}</span>
          <span data-testid="runner-bots">{countBots(r.botCount)}</span>
        </div>
      </div>
      <div className="rn-actions">
        <button
          type="button"
          className="btn sm"
          aria-expanded={open}
          aria-controls={panelId}
          aria-label={`Manage ${r.label}`}
          data-testid="runner-manage"
          onClick={() => setOpen(!open)}
        >
          {open ? 'Close' : 'Manage'}
        </button>
      </div>

      {open ? (
        <div className="rn-manage" id={panelId} role="group" aria-label={`Manage ${r.label}`} data-testid="runner-manage-panel">
          {r.status !== 'off' && r.statusDetail ? <p className="rn-detail rn-status-detail" data-testid="runner-status-detail">{r.statusDetail}</p> : null}
          {gateway ? <p className="rn-detail mono">{gateway}</p> : null}
          {r.kind === 'llm_gateway' ? <p className="rn-detail">Model name: <span className="mono">{r.modelAlias ?? 'none chosen'}</span></p> : null}
          {hasSignInScopeChoice(r) ? (
            <p className="rn-detail" data-testid="runner-signin-scope" data-scope={r.signInScope}>
              Sign-in: {scopeLine(r)}
            </p>
          ) : null}
          {network ? (
            <p className="rn-detail" data-testid="runner-network" data-mode={network.effective}>
              Network: {networkLine(network)}
              {network.note ? <span className="rn-warn"> {network.note}</span> : null}
            </p>
          ) : null}
          {where ? <p className={`rn-detail rn-place ${where.tone}`} data-testid="runner-place" data-state={placement?.state ?? 'unknown'}>{where.text}</p> : null}
          {warnsServerSignin(r) ? (
            <Callout tone="warn" title="These teams share one sign-in" testId="runner-server-signin-warning">{SERVER_SHARED_SIGNIN_WARNING}</Callout>
          ) : sharesSignin(r) ? (
            <p className="rn-detail faint" data-testid="runner-shared-signin-note">{SHARED_SIGNIN_NOTE}</p>
          ) : null}

          <div className="rn-group">
            <h4 className="rn-group-h">Use</h4>
            <div className="rn-group-b">
              <span className="rn-switch">
                <Toggle label={`Use ${r.label}`} checked={r.enabled} busy={busy} locked={Boolean(stuckOn)} {...(stuckOn ? { describedBy: stuckId } : {})} onChange={onSwitch} />
                <span aria-hidden="true">{r.enabled ? 'On' : 'Off'}</span>
              </span>
              <button
                type="button"
                className="btn sm"
                aria-pressed={r.isDefault}
                aria-label={r.isDefault ? `${r.label} is the default runner. Press to have no default.` : noDefault ? `${r.label} cannot be the default runner. ${noDefault}` : `Make ${r.label} the default runner`}
                title={noDefault ?? (r.isDefault ? 'The default runner' : 'Make this the default runner')}
                aria-disabled={noDefault ? true : undefined}
                data-testid="runner-default"
                onClick={() => {
                  if (!noDefault && !busy) onDefault();
                }}
              >
                {r.isDefault ? 'Default runner' : 'Make default'}
              </button>
            </div>
            {stuckOn ? <p className="rn-detail faint" id={stuckId}>{stuckOn}</p> : null}
            {noDefault && !r.isDefault ? <p className="rn-detail faint">{noDefault}</p> : null}
          </div>

          <div className="rn-group">
            <h4 className="rn-group-h">Check</h4>
            <div className="rn-group-b">
              <button type="button" className="btn sm" onClick={onTest} disabled={busy} data-testid="runner-test" aria-label={`Test ${r.label}`}>Test</button>
            </div>
          </div>

          <div className="rn-group">
            <h4 className="rn-group-h">Who may use it, and how it signs in</h4>
            <div className="rn-group-b">
              <button type="button" className="btn sm" onClick={onTeams} disabled={busy} data-testid="runner-teams-open" aria-label={`Teams for ${r.label}`}>Teams</button>
              {isSigninKind(r.kind) || hasAgentSignin(r) || isPerTeam(r) ? (
                <button
                  type="button"
                  className="btn sm"
                  onClick={onSignin}
                  disabled={busy}
                  data-testid={isPerTeam(r) ? 'runner-team-signins-open' : hasAgentSignin(r) ? 'runner-agent-signin-open' : 'runner-signin-open'}
                  aria-label={`Sign-in for ${r.label}`}
                >
                  Sign-in
                </button>
              ) : null}
              {hasSignInScopeChoice(r) ? (
                <button type="button" className="btn sm" onClick={onScope} disabled={busy} data-testid="runner-signin-scope-open" aria-label={`Who signs ${r.label} in`}>Who signs in</button>
              ) : null}
              {hasFullAccessChoice(r) ? (
                <button type="button" className="btn sm" onClick={onFullAccess} disabled={busy} data-testid="runner-full-access-open" aria-label={`Full access for ${r.label}`}>
                  Full access: {r.fullAccess ? 'on' : 'off'}
                </button>
              ) : null}
            </div>
          </div>

          {(hasPodNetworkChoice(r) && network) || hasNodeChoice(r) ? (
            <div className="rn-group">
              <h4 className="rn-group-h">Where it runs</h4>
              <div className="rn-group-b">
                {hasPodNetworkChoice(r) && network ? (
                  <button type="button" className="btn sm" onClick={onNetwork} disabled={busy} data-testid="runner-network-open" aria-label={`Network for ${r.label}`}>Network</button>
                ) : null}
                {hasNodeChoice(r) ? (
                  <button type="button" className="btn sm" onClick={onNode} disabled={busy} data-testid="runner-node-open" aria-label={`Machine for ${r.label}`}>Machine</button>
                ) : null}
              </div>
            </div>
          ) : null}

          <div className="rn-group">
            <h4 className="rn-group-h">Settings</h4>
            <div className="rn-group-b">
              <button type="button" className="btn sm" onClick={onEdit} disabled={busy} data-testid="runner-edit-open" aria-label={`Change ${r.label}`}>Change</button>
            </div>
          </div>

          <DangerZone title="Delete this runner">
            <div className="dz-row">
              <div className="dz-text">
                <b>Delete {r.label}</b>
                {r.botCount > 0 ? `${countBots(r.botCount)} still run on it, so the server refuses until they are moved.` : 'Its settings and stored key are removed. This cannot be undone.'}
              </div>
              <button type="button" className="btn danger" onClick={onDelete} disabled={busy} data-testid="runner-delete" aria-label={`Delete ${r.label}`}>Delete</button>
            </div>
          </DangerZone>
        </div>
      ) : null}
    </li>
  );
}
