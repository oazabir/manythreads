import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { CheckIcon, DownIcon } from '../../shell/icons';

/** A filter chip. Off it is outlined; on it is filled and carries a check mark, so the state is never only a colour. `aria-pressed` says it to a screen reader. */
export function AuditChip({ on, children, onClick, title, mask, ...rest }: { on: boolean; children: ReactNode; onClick: () => void; title?: string; mask?: boolean; 'data-outcome'?: string; 'data-range'?: string }) {
  return (
    <button type="button" className="audit-chip" aria-pressed={on} title={title} data-vt-mask={mask ? '' : undefined} onClick={onClick} {...rest}>
      {on ? <CheckIcon size={12} /> : null}
      <span>{children}</span>
    </button>
  );
}

/**
 * The "More…" chip: a button that opens a short menu of the people who are not chips yet. Choosing one closes the menu and turns that person into a chip.
 * Escape and a click anywhere else close it; the arrow keys move between the entries.
 */
export function ChipMenu({ label, menuLabel, items, onPick }: { label: string; menuLabel: string; items: Array<{ id: string; name: string }>; onPick: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const id = useId();
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent): void => {
      if (root.current && !root.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', away);
    return () => document.removeEventListener('mousedown', away);
  }, [open]);
  const move = (e: React.KeyboardEvent): void => {
    if (e.key === 'Escape') {
      setOpen(false);
      root.current?.querySelector<HTMLButtonElement>('.audit-chip-menu-btn')?.focus();
      return;
    }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const all = [...(root.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? [])];
    const at = all.indexOf(document.activeElement as HTMLButtonElement);
    const to = e.key === 'ArrowDown' ? (at + 1) % all.length : (at - 1 + all.length) % all.length;
    all[to]?.focus();
    e.preventDefault();
  };
  return (
    <div className="audit-chip-menu" ref={root} onKeyDown={move}>
      <button
        type="button"
        className="audit-chip audit-chip-menu-btn"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        aria-label={menuLabel}
        data-testid="audit-more-who"
        onClick={() => setOpen((o) => !o)}
      >
        <span>{label}</span>
        <DownIcon size={10} />
      </button>
      {open ? (
        <div className="audit-menu" id={id} role="menu" aria-label={menuLabel} data-vt-mask>
          {items.map((p) => (
            <button
              key={p.id}
              type="button"
              role="menuitem"
              className="audit-menu-item"
              onClick={() => {
                setOpen(false);
                onPick(p.id);
              }}
            >
              {p.name}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
