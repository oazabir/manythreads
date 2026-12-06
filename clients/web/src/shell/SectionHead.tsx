import type { ComponentType, ReactNode } from 'react';
import { Link } from 'react-router';
import { FoldButton } from './FoldButton';

/**
 * The top-level row of a sidebar section (Channels, Direct messages, Projects, Bots): the same look as a page row above it (an icon in the icon column, the label
 * in the same size and colour), with the fold button at the right end. With an address the row opens the section's page; `children` sit between the label and the fold
 * button (the channel list's options).
 */
export function SectionHead({
  label,
  icon: Icon,
  href,
  hint,
  folded,
  onToggle,
  children,
}: {
  label: string;
  icon: ComponentType;
  href?: string | null;
  hint?: ReactNode;
  /** Whether the section is folded; with `onToggle` it draws the fold button. */
  folded?: boolean;
  onToggle?: (() => void) | undefined;
  children?: ReactNode;
}) {
  const body = (
    <>
      <span className="ic" aria-hidden="true"><Icon /></span>
      <span className="it-label">{label}</span>
      {hint}
    </>
  );
  return (
    <div className="sec-row">
      {href ? <Link className="it sec sec-link" to={href}>{body}</Link> : <div className="it sec">{body}</div>}
      {children}
      {onToggle ? <FoldButton folded={folded === true} label={label} onToggle={onToggle} /> : null}
    </div>
  );
}
