import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { AuditChip, ChipMenu } from '../src/screens/audit/chips';

// A filter chip that is on says so three ways: `aria-pressed`, a check mark and a filled style (P56-01).

const css = readFileSync(new URL('../src/styles/s56-status.css', import.meta.url), 'utf8');
const rule = (selector: string): string => {
  const at = css.indexOf(`${selector} {`);
  return at < 0 ? '' : css.slice(at, css.indexOf('}', at));
};

describe('the audit filter chips', () => {
  it('an off chip has aria-pressed false and no check mark', () => {
    const html = renderToStaticMarkup(<AuditChip on={false} onClick={() => undefined}>Done</AuditChip>);
    expect(html).toContain('aria-pressed="false"');
    expect(html).not.toContain('<svg');
  });

  it('an on chip has aria-pressed true and a check mark, and its name stays the plain word', () => {
    const html = renderToStaticMarkup(<AuditChip on onClick={() => undefined}>Done</AuditChip>);
    expect(html).toContain('aria-pressed="true"');
    expect(html).toContain('<svg');
    expect(html).toContain('<span>Done</span>');
  });

  it('draws a pressed chip filled, with text that reads on the fill', () => {
    const on = rule(".audit-chip[aria-pressed='true']");
    expect(on).toContain('background: var(--human)');
    expect(on).toContain('color: var(--on-you)');
  });

  it('draws the "More…" chip like the other chips: not dashed', () => {
    const html = renderToStaticMarkup(<ChipMenu label="More…" menuLabel="More people" items={[{ id: 'a', name: 'Omar' }]} onPick={() => undefined} />);
    expect(html).toContain('class="audit-chip audit-chip-menu-btn"');
    expect(css).not.toMatch(/audit-chip-menu-btn[^}]*dashed/);
  });
});
