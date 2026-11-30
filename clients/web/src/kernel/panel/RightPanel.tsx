import { useEffect, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { flushSync } from 'react-dom';
import './builtins';
import { BackIcon, CloseIcon, ExpandIcon, RestoreIcon } from '../../shell/icons';
import { useNarrow } from '../../shell/useNarrow';
import { PANEL_MIN, PANEL_STEP, clampPanelWidth, maxPanelWidth, threadLayout, usePanelWidth, widthFromPointer } from './panelSize';
import { panelRegistry } from './registry';
import { PanelSubContext, PanelTitleContext, PanelToolsContext } from './sub';
import { useEscapeToClose, usePanel } from './usePanel';
import { PANES, usePaneWidth } from '../panes/paneWidth';

/** The right-hand panel (landmark `right-panel`): hidden until an entry is open; the top entry is rendered, Back walks down. */
export function RightPanel() {
  const panel = usePanel();
  const [sub, setSub] = useState<string | null>(null);
  const [title, setTitle] = useState<string | null>(null);
  const [tools, setTools] = useState<HTMLElement | null>(null);
  const narrow = useNarrow();
  const size = usePanelWidth();
  // the sidebar's width, which the person may change too (kernel/panes): the panel leaves the channel its room beside whatever it is
  const railAsked = usePaneWidth(PANES.sidebar).width;
  const [viewport, setViewport] = useState(() => window.innerWidth);
  const [expanded, setExpanded] = useState(false);
  const [dragging, setDragging] = useState(false);
  const top = panel.entries.at(-1);
  const def = top ? panelRegistry.get(top.type) : undefined;
  const isThread = top?.type === 'thread';
  // a file is read in more room too: the same Expand button as a thread (a file never fills the window by itself)
  const isFile = top?.type === 'file';
  const expandable = isThread || isFile;
  // a narrower window clamps the kept width again; the panel closing, or showing something that is not a thread, ends the expanded view
  useEffect(() => {
    // Rendered at once, before the browser lays the frame out: a layout that waited a frame would squeeze the channel beside a 500 px panel to
    // ~100 px, and its message list would measure every row at that width (and lose the reader's place).
    const on = (): void => flushSync(() => setViewport(window.innerWidth));
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);
  useEffect(() => {
    if (!top || !expandable) setExpanded(false);
  }, [top, expandable]);
  // Esc first brings an expanded thread back to its width; only then does it close the panel
  useEscapeToClose(panel.open, expanded ? () => setExpanded(false) : panel.close);

  // as drawn: the stylesheet caps the sidebar to leave 360 px beside it (shell.css)
  const rail = Math.min(railAsked, Math.max(0, viewport - 360));
  const max = maxPanelWidth(viewport, rail);
  const shown = clampPanelWidth(size.width, viewport, rail);
  // where the entry is drawn follows the window (never stored): a thread that no longer fits beside the channel fills the area, and goes back to the person's width when the window is wide again
  const layout = threadLayout({ viewport, narrow, isThread: isThread || (isFile && expanded), expanded, rail });
  const resizable = layout !== 'sheet';
  const fill = layout === 'fill';
  const auto = fill && !expanded;
  const onDown = (e: ReactPointerEvent<HTMLDivElement>): void => {
    if (e.button !== 0) return;
    e.preventDefault(); // no text selection starts under the drag
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragging(true);
  };
  const onMove = (e: ReactPointerEvent<HTMLDivElement>): void => {
    if (dragging) size.set(widthFromPointer(e.clientX, window.innerWidth, rail));
  };
  const onUp = (e: ReactPointerEvent<HTMLDivElement>): void => {
    if (!dragging) return;
    setDragging(false);
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    size.keep(widthFromPointer(e.clientX, window.innerWidth, rail));
  };
  const onKey = (e: ReactKeyboardEvent<HTMLDivElement>): void => {
    // the bar is on the panel's left edge: left makes the panel wider, right narrower
    let width: number;
    switch (e.key) {
      case 'Home':
        width = PANEL_MIN;
        break;
      case 'End':
        width = max;
        break;
      case 'ArrowLeft':
        width = clampPanelWidth(shown + PANEL_STEP, window.innerWidth, rail);
        break;
      case 'ArrowRight':
        width = clampPanelWidth(shown - PANEL_STEP, window.innerWidth, rail);
        break;
      default:
        return;
    }
    e.preventDefault();
    size.keep(width);
  };

  return (
    <aside
      className="region right-panel"
      data-landmark="right-panel"
      data-expanded={auto ? 'auto' : fill ? 'true' : undefined}
      data-dragging={dragging ? 'true' : undefined}
      aria-label="Panel"
      hidden={!top}
      style={top && resizable && !fill ? { width: shown } : undefined}
    >
      {top ? (
        <>
          {resizable && !fill ? (
            <div
              className="panel-resizer"
              role="separator"
              aria-orientation="vertical"
              aria-label="Resize panel"
              aria-valuemin={PANEL_MIN}
              aria-valuemax={max}
              aria-valuenow={shown}
              tabIndex={0}
              data-testid="panel-resizer"
              onPointerDown={onDown}
              onPointerMove={onMove}
              onPointerUp={onUp}
              onPointerCancel={onUp}
              onKeyDown={onKey}
              onDoubleClick={size.restoreDefault}
            />
          ) : null}
          <header className="panel-head" data-landmark="panel-header">
            {auto ? (
              <button type="button" className="icon-btn" aria-label="Back to the channel" data-testid="panel-back-channel" onClick={panel.hasBack ? panel.back : panel.close}><BackIcon /></button>
            ) : panel.hasBack ? (
              <button type="button" className="icon-btn" aria-label="Back" onClick={panel.back}><BackIcon /></button>
            ) : null}
            <div className="panel-titles">
              {/* a file's line names who changed it last and when, so the visual tests paint it over */}
              <h2 className="panel-title" data-testid="panel-title">{title ?? def?.label ?? 'Panel'}</h2>
              {sub ? <p className="panel-sub" data-testid="thread-channel" data-vt-mask={top.type === 'file' ? true : undefined}>{sub}</p> : null}
            </div>
            {/* one row of icon buttons on the right (P34-06): the entry's own (a thread's Follow and Open channel), then Expand and Close */}
            <div className="panel-tools" data-testid="panel-tools">
              <div className="panel-tools-own" ref={setTools} />
              {resizable && expandable && !auto ? (
                <button type="button" className="icon-btn panel-expand" aria-label={expanded ? 'Restore' : isFile ? 'Expand file' : 'Expand thread'} aria-pressed={expanded} title={expanded ? 'Restore' : isFile ? 'Expand file' : 'Expand thread'} data-testid="panel-expand" onClick={() => setExpanded((v) => !v)}>
                  {expanded ? <RestoreIcon /> : <ExpandIcon />}
                </button>
              ) : null}
              <button type="button" className="icon-btn panel-close" aria-label="Close panel" title="Close" onClick={panel.close}><CloseIcon /></button>
            </div>
          </header>
          <div className="panel-body" data-landmark="panel-body" data-panel-entry={`${top.type}:${top.id}`}>
            {def ? (
              <PanelSubContext.Provider value={setSub}>
                <PanelTitleContext.Provider value={setTitle}>
                  <PanelToolsContext.Provider value={tools}>
                    <def.Component entry={top} />
                  </PanelToolsContext.Provider>
                </PanelTitleContext.Provider>
              </PanelSubContext.Provider>
            ) : (
              <div className="panel-empty">
                <p className="panel-empty-title">Not available</p>
                <p className="panel-empty-body">This item cannot be shown here.</p>
              </div>
            )}
          </div>
        </>
      ) : null}
    </aside>
  );
}
