import { useEffect, useState, type KeyboardEvent } from 'react';
import type { UsageDay } from '@manythreads/shared';
import { barHeight, barLabel, chartSummary, dayMonth, failedShare, fillDays, outlierCap } from './format';

/**
 * A bar chart in plain HTML and CSS: one column per day of the range (a day with nothing is a 0, never a gap in the axis), tallest day = full
 * height, a baseline and two light grid lines. The failed part of a bar is drawn at its foot. Every column can be focused (arrow keys move
 * between them, Tab leaves the chart) and shows its day and number as a tooltip on hover and on focus; a screen reader reads the same text.
 * Esc puts the tooltip away until the pointer or the focus moves to a bar again (WCAG 1.4.13); the tooltip sits in a band above the plot, so it never covers the title.
 * A chart with nothing in it is a dotted line saying "No data yet".
 * A legend names the colours (the failed part is also hatched, so it does not rest on colour alone). A line under the date axis says the day the pointer or the focus
 * is on (the tooltip does not exist on a phone, where a tap focuses the bar), or the busiest day when none is. When one day is more than three times the next one,
 * the bars are cut off a little above the second tallest and the chart says so; "Show full scale" draws them as they are.
 */
export function DayChart({ title, id, days, rangeDays, pick, failed, unit, barUnit, format, legend }: {
  title: string;
  id: string;
  days: readonly UsageDay[];
  /** How many days the picked range has; the axis always has that many columns. */
  rangeDays?: number;
  pick: (d: UsageDay) => number;
  failed?: (d: UsageDay) => number;
  unit: string;
  /** The word after the number in a bar's label ("18 runs"); empty when the number says it itself ("$3.20"). */
  barUnit: string;
  format: (n: number) => string;
  /** What the bar's colours mean: the first item is the bar, the second (when `failed` is given) its failed part. */
  legend: readonly [string, string?];
}) {
  const all = fillDays(days, rangeDays ?? days.length);
  const max = all.reduce((m, d) => Math.max(m, pick(d)), 0);
  const cap = outlierCap(all.map(pick));
  const [fullScale, setFullScale] = useState(false);
  const cut = cap !== null && !fullScale;
  const top = cut ? cap : max;
  const busiest = all.reduce<UsageDay | null>((best, d) => (best === null || pick(d) > pick(best) ? d : best), null);
  // the day the pointer or the focus is on, for the line under the plot
  const [shown, setShown] = useState<number | null>(null);
  const first = all[0];
  const last = all[all.length - 1];
  const [picked, setActive] = useState(all.length - 1);
  // the range can shrink while the chart stays mounted (7 days after 30): a stale index must not leave every bar out of the tab order
  const active = Math.min(Math.max(picked, 0), Math.max(all.length - 1, 0));

  // Esc dismisses the tooltip; a new bar (pointer or focus) brings it back
  const [tipOff, setTipOff] = useState(false);
  useEffect(() => {
    if (tipOff) return undefined;
    const onKey = (e: globalThis.KeyboardEvent) => { if (e.key === 'Escape') setTipOff(true); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [tipOff]);

  const move = (e: KeyboardEvent<HTMLElement>, i: number) => {
    const to = e.key === 'ArrowRight' ? i + 1 : e.key === 'ArrowLeft' ? i - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? all.length - 1 : null;
    if (to === null || to < 0 || to >= all.length) return;
    e.preventDefault();
    setActive(to);
    (e.currentTarget.parentElement?.children[to] as HTMLElement | undefined)?.focus();
  };

  return (
    <section className="box" aria-labelledby={id} data-testid={`usage-chart-${id}`} data-tip={tipOff ? 'off' : undefined}>
      <h2 className="box-h" id={id}>{title}</h2>
      <p className="sr-only">{chartSummary(all, pick, unit)}</p>
      {max > 0 ? (
        <div className="usage-plot">
          <div className="usage-y d" aria-hidden="true"><span>{format(top)}{cut ? '+' : ''}</span><span>{format(barUnit ? Math.round(top / 2) : top / 2)}</span><span>0</span></div>
          <div className="usage-field">
            <div className="usage-grid" aria-hidden="true"><i /><i /><i /></div>
            <div className="usage-bars" role="group" aria-label={`${title}, one bar for each day`} onMouseLeave={() => setShown(null)} onBlur={() => setShown(null)}>
              {all.map((d, i) => {
                const v = pick(d);
                const f = failed ? failed(d) : 0;
                const text = barLabel(d.day, format(v), barUnit, f);
                return (
                  <div
                    className="usage-col"
                    key={d.day}
                    role="img"
                    aria-label={text}
                    tabIndex={i === active ? 0 : -1}
                    data-edge={i < all.length / 6 ? 'start' : i >= all.length - all.length / 6 ? 'end' : undefined}
                    onFocus={() => { setActive(i); setShown(i); setTipOff(false); }}
                    onMouseEnter={() => { setShown(i); setTipOff(false); }}
                    onKeyDown={(e) => move(e, i)}
                  >
                    <div className="usage-bar" data-cut={cut && v > top ? 'true' : undefined} style={{ height: `${barHeight(v, top)}%` }}>
                      {f > 0 ? <div className="usage-bar-bad" style={{ height: `${failedShare(f, v)}%` }} /> : null}
                    </div>
                    <span className="usage-tip" aria-hidden="true">{text}</span>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      ) : (
        <div className="usage-empty" role="img" aria-label={`No ${unit} yet`}>
          <span className="d">No data yet</span>
          <span className="usage-empty-line" aria-hidden="true" />
        </div>
      )}
      {first && last ? (
        <div className="usage-axis d" aria-hidden="true">
          <span>{dayMonth(first.day)}</span>
          <span>{dayMonth(last.day)}</span>
        </div>
      ) : null}
      {max > 0 ? (
        <p className="usage-read" data-testid={`usage-read-${id}`} aria-hidden="true">
          {shown !== null && all[shown]
            ? barLabel(all[shown].day, format(pick(all[shown])), barUnit, failed ? failed(all[shown]) : 0)
            : busiest ? `Busiest day, ${barLabel(busiest.day, format(pick(busiest)), barUnit, failed ? failed(busiest) : 0)}. Point at a bar or move to it with the arrow keys to read another day.` : null}
        </p>
      ) : null}
      {max > 0 ? (
        <ul className="usage-legend" aria-label="What the colours mean">
          <li><i className="usage-key" aria-hidden="true" />{legend[0]}</li>
          {failed && legend[1] ? <li><i className="usage-key bad" aria-hidden="true" />{legend[1]}</li> : null}
        </ul>
      ) : null}
      {cap !== null && busiest ? (
        <p className="usage-cutnote d" data-testid={`usage-cut-${id}`}>
          {cut
            ? `One day, ${dayMonth(busiest.day)} (${format(max)}), is far above the others, so bars are cut off at ${format(cap)} to keep the other days readable. Cut bars have a break near the top.`
            : `Showing the full scale: ${dayMonth(busiest.day)} (${format(max)}) is far above the other days.`}{' '}
          <button type="button" className="btn s" aria-pressed={fullScale} onClick={() => setFullScale((v) => !v)}>Show full scale</button>
        </p>
      ) : null}
    </section>
  );
}
