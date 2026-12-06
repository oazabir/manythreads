import type { ReactNode } from 'react';
import { BackIcon, CopyTextIcon, NextIcon, RegenerateIcon } from '../../shell/icons';

/**
 * What a person can do with one answer, under it: copy it, bookmark it, ask again, move between the answers to the same message (‹ 2 / 3 ›), (no thumbs, owner 2026-12-06). Sharing, saving as a page and handing to a bot belong to an Answer card and are drawn by it. Every control is a real button with a name.
 */
export type ReplyActionsProps = {
  position: { at: number; of: number } | null;
  /** False while another answer is being written for this message. */
  canRegenerate: boolean;
  onCopy: () => void;
  onRegenerate: () => void;
  onPrevious: (() => void) | null;
  onNext: (() => void) | null;
  /** The bookmark toggle of the answer (P36-08), drawn next to Copy; left out where bookmarks are not offered. */
  bookmark?: ReactNode;
};

export function ReplyActions(p: ReplyActionsProps) {
  return (
    <div className="ch-actions" role="group" aria-label="Answer actions" data-testid="chat-reply-actions">
      {p.position ? (
        <span className="ch-variants" data-testid="chat-variants">
          <button type="button" className="ch-act" aria-label="Previous answer" disabled={p.onPrevious === null} onClick={() => p.onPrevious?.()} data-testid="chat-variant-prev"><BackIcon /></button>
          <span className="ch-variant-pos" aria-live="polite" data-testid="chat-variant-pos">{p.position.at} / {p.position.of}</span>
          <button type="button" className="ch-act" aria-label="Next answer" disabled={p.onNext === null} onClick={() => p.onNext?.()} data-testid="chat-variant-next"><NextIcon /></button>
        </span>
      ) : null}
      <button type="button" className="ch-act" aria-label="Copy the answer" title="Copy" onClick={p.onCopy} data-testid="chat-copy"><CopyTextIcon /></button>
      {p.bookmark ?? null}
      <button type="button" className="ch-act" aria-label="Ask again" title="Ask again" disabled={!p.canRegenerate} onClick={p.onRegenerate} data-testid="chat-regenerate"><RegenerateIcon /></button>
    </div>
  );
}
