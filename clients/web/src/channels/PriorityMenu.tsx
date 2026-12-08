import { useEffect, useId, useRef, useState, type ComponentType, type KeyboardEvent } from 'react';
import type { MessagePriorityChoice, MessagePriorityLevel } from '@manythreads/shared';
import { Toggle } from '../components/ui';
import { CheckIcon, PriorityImportantIcon, PriorityStandardIcon, PriorityUrgentIcon } from '../shell/icons';
import {
  ACK_HINT, ACK_LABEL, PERSISTENT_HINT, PERSISTENT_LABEL, PRIORITY_LEVELS, PRIORITY_TITLE, ackReason, checkApply, persistentReason, persistentRefusal, withAck, withLevel, withPersistent,
} from './priority';

/*
 * The composer's Message priority menu (P49-01): Standard, Important or Urgent, a switch to ask for an acknowledgement, a switch for persistent notifications
 * (Urgent only), Cancel and Apply. It is a small dialog that is not modal: it opens above the box, takes the focus, keeps it while Tab goes round it, and Esc
 * (handled by the composer, which also gives the focus back to the button) closes it. The choices are drafted here and only Apply hands them to the composer;
 * Cancel drops them. The words of the menu are priority.ts's.
 */

const ICONS: Record<MessagePriorityLevel, ComponentType> = { standard: PriorityStandardIcon, important: PriorityImportantIcon, urgent: PriorityUrgentIcon };

export function PriorityMenu({ id, applied, direct, text, onApply, onCancel }: {
  id: string;
  /** The choice the composer holds now: what the menu opens on, and what Cancel leaves. */
  applied: MessagePriorityChoice;
  /** A direct message always has someone to notify; a channel message is for the people it mentions. */
  direct: boolean;
  /** The words in the box now: persistent notifications need someone mentioned in them. */
  text: string;
  onApply: (choice: MessagePriorityChoice) => void;
  onCancel: () => void;
}) {
  const [draft, setDraft] = useState<MessagePriorityChoice>(applied);
  const root = useRef<HTMLDivElement>(null);
  const uid = useId();
  const level = (l: MessagePriorityLevel): string => `${uid}-${l}`;
  const ids = { ack: `${uid}-ack`, ackHint: `${uid}-ack-h`, ackWhy: `${uid}-ack-w`, per: `${uid}-per`, perHint: `${uid}-per-h`, perWhy: `${uid}-per-w`, apply: `${uid}-apply` };

  // the menu opens with the focus on the chosen level
  useEffect(() => {
    document.getElementById(level(applied.level))?.focus();
    // opened once: the focus is not taken back from where the person moved it
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const ackOff = ackReason(draft.level);
  const perOff = persistentReason(draft.level);
  const refusal = persistentRefusal(draft, { direct, text });
  const apply = (): void => {
    const checked = checkApply(draft, { direct, text });
    if (checked.ok) onApply(checked.choice);
  };

  const onLevelKey = (e: KeyboardEvent<HTMLDivElement>): void => {
    const keys = ['ArrowDown', 'ArrowRight', 'ArrowUp', 'ArrowLeft', 'Home', 'End'];
    if (!keys.includes(e.key)) return;
    e.preventDefault();
    const at = PRIORITY_LEVELS.findIndex((l) => l.level === draft.level);
    const to = e.key === 'Home' ? 0 : e.key === 'End' ? PRIORITY_LEVELS.length - 1 : (at + (e.key === 'ArrowDown' || e.key === 'ArrowRight' ? 1 : -1) + PRIORITY_LEVELS.length) % PRIORITY_LEVELS.length;
    const next = PRIORITY_LEVELS[to];
    if (!next) return;
    setDraft((d) => withLevel(d, next.level));
    document.getElementById(level(next.level))?.focus();
  };

  // Tab goes round the menu: it is a small dialog, and leaving it by Tab would leave it open behind the person
  const onTab = (e: KeyboardEvent<HTMLDivElement>): void => {
    if (e.key !== 'Tab') return;
    const list = [...(root.current?.querySelectorAll<HTMLElement>('button:not(:disabled):not([tabindex="-1"])') ?? [])];
    const first = list[0];
    const last = list[list.length - 1];
    if (!first || !last) return;
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  };

  return (
    <div ref={root} id={id} className="mp-pop" role="dialog" aria-label={PRIORITY_TITLE} onKeyDown={onTab} data-testid="priority-menu">
      <div className="mp">
        <h2 className="mp-title">{PRIORITY_TITLE}</h2>
        <div className="mp-levels" role="radiogroup" aria-label="Priority" onKeyDown={onLevelKey}>
          {PRIORITY_LEVELS.map((l) => {
            const Icon = ICONS[l.level];
            const on = draft.level === l.level;
            return (
              <button
                key={l.level}
                id={level(l.level)}
                type="button"
                role="radio"
                aria-checked={on}
                tabIndex={on ? 0 : -1}
                className={`mp-level ${l.level} ${on ? 'on' : ''}`}
                data-testid={`priority-level-${l.level}`}
                onClick={() => setDraft((d) => withLevel(d, l.level))}
              >
                <span className="mp-ic" aria-hidden="true"><Icon /></span>
                <span className="mp-name">{l.label}</span>
                {on ? <span className="mp-check" aria-hidden="true"><CheckIcon /></span> : null}
              </button>
            );
          })}
        </div>
        <div className="mp-opts">
          <div className="mp-opt">
            <div className="mp-opt-text">
              <span id={ids.ack} className="mp-opt-name">{ACK_LABEL}</span>
              <small id={ids.ackHint} className="mp-opt-hint">{ACK_HINT}</small>
              {ackOff ? <small id={ids.ackWhy} className="mp-why">{ackOff}</small> : null}
            </div>
            <Toggle
              label={ACK_LABEL}
              checked={draft.requestAck}
              locked={ackOff !== null}
              describedBy={ackOff ? `${ids.ackHint} ${ids.ackWhy}` : ids.ackHint}
              onChange={(on) => setDraft((d) => withAck(d, on))}
              testId="priority-ack"
            />
          </div>
          <div className="mp-opt">
            <div className="mp-opt-text">
              <span id={ids.per} className="mp-opt-name">{PERSISTENT_LABEL}</span>
              <small id={ids.perHint} className="mp-opt-hint">{PERSISTENT_HINT}</small>
              {perOff ? <small id={ids.perWhy} className="mp-why">{perOff}</small> : null}
              {refusal && !perOff ? <small id={ids.perWhy} className="mp-why bad" role="alert" data-testid="priority-refusal">{refusal}</small> : null}
            </div>
            <Toggle
              label={PERSISTENT_LABEL}
              checked={draft.persistent}
              locked={perOff !== null}
              describedBy={perOff || refusal ? `${ids.perHint} ${ids.perWhy}` : ids.perHint}
              onChange={(on) => setDraft((d) => withPersistent(d, on))}
              testId="priority-persistent"
            />
          </div>
        </div>
        <div className="mp-actions">
          <button type="button" className="btn s" onClick={onCancel} data-testid="priority-cancel">Cancel</button>
          <button
            id={ids.apply}
            type="button"
            className="btn primary s"
            aria-disabled={refusal !== null || undefined}
            aria-describedby={refusal !== null ? ids.perWhy : undefined}
            onClick={apply}
            data-testid="priority-apply"
          >
            Apply
          </button>
        </div>
      </div>
    </div>
  );
}
