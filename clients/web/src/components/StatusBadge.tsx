import type { ReactNode } from 'react';

export type StatusTone = 'ok' | 'warn' | 'bad' | 'off' | 'info';

/**
 * The one status mark for Settings (P56-01): a dot, then a word. The word always says the state, so colour is never the only cue.
 * `ok` green (working), `warn` amber (needs a look), `bad` red (failed), `off` grey (switched off, not set up), `info` blue (a fact).
 */
export function StatusBadge({ tone, children, title, testId }: { tone: StatusTone; children: ReactNode; title?: string; testId?: string }) {
  return (
    <span className={`st-badge ${tone}`} title={title} data-testid={testId}>
      <span className="st-dot" aria-hidden="true" />
      {children}
    </span>
  );
}

/** A box that draws a sentence people must not skip: `info` (blue), `warn` (amber) or `bad` (red). */
export function Callout({ tone = 'info', title, children, testId }: { tone?: 'info' | 'warn' | 'bad'; title?: string; children: ReactNode; testId?: string }) {
  return (
    <div className={`callout ${tone}`} role={tone === 'bad' ? 'alert' : 'note'} data-testid={testId}>
      <span className="callout-ico" aria-hidden="true">{tone === 'info' ? 'i' : '!'}</span>
      <div className="callout-text">
        {title ? <b className="callout-title">{title}</b> : null}
        <div>{children}</div>
      </div>
    </div>
  );
}

/** A section for the steps that cannot be undone (remove, archive, delete): red edge, its own heading, always the last block on a page. */
export function DangerZone({ title = 'Danger zone', children, testId }: { title?: string; children: ReactNode; testId?: string }) {
  return (
    <section className="danger-zone" aria-label={title} data-testid={testId}>
      <h3 className="danger-title">{title}</h3>
      {children}
    </section>
  );
}
