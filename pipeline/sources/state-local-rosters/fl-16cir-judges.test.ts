import { describe, expect, it } from 'vitest';
import { cleanRows, rowCarriesContact } from './types.ts';
import { FL_16CIR_JUDGES_URL, parseFl16CirJudgesHtml } from './fl-16cir-judges.ts';

const SAMPLE_HTML = `<!doctype html><html><body>
<div data-elementor-type="loop-item" class="e-loop-item judge-category-chief judge-category-circuit">
  <h3>Judge Alice A. Example</h3>
  <p>Email: assistant@example.invalid</p>
  <p>Office: (555) 010-1000</p>
</div>
<div data-elementor-type="loop-item" class="e-loop-item judge-category-county">
  <h3>Judge Robert B. Sample</h3>
  <p>Office: (555) 010-1001</p>
</div>
<div data-elementor-type="loop-item" class="e-loop-item judge-category-senior">
  <h3>Judge Retired Senior</h3>
</div>
</body></html>`;

describe('parseFl16CirJudgesHtml', () => {
  it('extracts sitting Monroe County Circuit and County judges and excludes Senior Judges', () => {
    const parsed = parseFl16CirJudgesHtml(SAMPLE_HTML, {
      sourceUrl: FL_16CIR_JUDGES_URL,
      readOn: '2026-12-23',
    });
    expect(parsed).not.toBeNull();
    expect(parsed?.unread).toEqual([]);
    expect(
      parsed?.rows.map((r) => [r.officeTitle, r.unit.kind, r.unit.name, r.holder?.full, r.role]),
    ).toEqual([
      ['Circuit Judge, Judicial Circuit 16', null, 'Florida', 'Alice A. Example', 'Chief Judge'],
      [
        'County Court Judge, Monroe County',
        'county',
        'Monroe County',
        'Robert B. Sample',
        'County Court Judge',
      ],
    ]);
    const clean = cleanRows(parsed?.rows ?? []);
    expect(clean.droppedContact).toBe(0);
    expect(clean.rows.some((r) => rowCarriesContact(r))).toBe(false);
  });
});
