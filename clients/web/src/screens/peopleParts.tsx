import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Toggle } from '../components/ui';

/** A short "Saved" note that clears itself (about 2 s). `flash()` shows it; `Saved` draws it as a polite status so a screen reader hears it. */
export function useSavedNote(): { saved: boolean; flash: () => void } {
  const [saved, setSaved] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);
  const flash = useCallback(() => {
    setSaved(true);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setSaved(false), 2000);
  }, []);
  return { saved, flash };
}

/** The status region stays in the page (empty) so the note is announced when it appears. */
export function SavedNote({ saved }: { saved: boolean }) {
  return <span role="status" className="faint ppl-saved">{saved ? 'Saved' : ''}</span>;
}

/**
 * One switch row for the People pages: a title and what it does on the left; on the right the state in words ("On" / "Off"), the switch and a "Saved" note.
 * A switch that cannot be used says why in `reason` (shown under the text, linked to the switch for screen readers); it never just goes grey.
 */
export function SwitchRow({ id, title, description, checked, onChange, disabled, busy, stateText, switchLabel, testId, reason, saved }: {
  id: string;
  title: string;
  description: ReactNode;
  checked: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean;
  busy?: boolean;
  /** replaces "On" / "Off" when a better word exists ("Off for members") */
  stateText?: { on: string; off: string };
  /** the accessible name of the switch, when it differs from the title */
  switchLabel?: string;
  testId?: string;
  reason?: ReactNode;
  saved: boolean;
}) {
  const words = stateText ?? { on: 'On', off: 'Off' };
  return (
    <li className="srow ppl-switch-row">
      <div className="ppl-switch-text">
        <div id={`${id}-t`}>{title}</div>
        <div className="d" id={`${id}-d`}>{description}</div>
        {reason ? <div className="ppl-reason" id={`${id}-why`}>{reason}</div> : null}
      </div>
      <div className="ppl-switch-ctl">
        <SavedNote saved={saved} />
        <span className={`ppl-state ${checked ? 'on' : 'off'}`} data-testid={testId ? `${testId}-state` : undefined}>{checked ? words.on : words.off}</span>
        <Toggle label={switchLabel ?? title} checked={checked} onChange={onChange} disabled={disabled} busy={busy} describedBy={reason ? `${id}-d ${id}-why` : `${id}-d`} testId={testId} />
      </div>
    </li>
  );
}

/** A team tag as a chip: "on-call" for `role:on-call`, with the team beside it when known. The full name stays readable for screen readers and in the title. */
export function TagChip({ tag, teams }: { tag: string; teams?: readonly string[] }) {
  const label = tag.startsWith('role:') ? tag.slice('role:'.length) : tag;
  return (
    <span className="tagx" title={tag}>
      <span className="sr-only">{tag.startsWith('role:') ? 'role:' : ''}</span>
      {label}
      {teams && teams.length > 0 ? <span className="tagx-team"> in {teams.join(', ')}</span> : null}
    </span>
  );
}
