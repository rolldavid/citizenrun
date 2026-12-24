import { describe, expect, it } from 'vitest';
import { cleanRows, rowCarriesContact } from './types.ts';
import {
  VA_FAIRFAX_SCHOOL_BOARD_URL,
  parseVaFairfaxSchoolBoardHtml,
} from './va-fairfax-school-board.ts';

const SAMPLE_HTML = `<!doctype html><html><body>
<article class="c-staff-teaser">
  <div class="c-staff-teaser__title"><span>Alice Example</span></div>
  <div class="c-staff-teaser__staff-title">Braddock District Representative, Chair</div>
</article>
<article class="c-staff-teaser">
  <div class="c-staff-teaser__title"><span>Dr. Robert Sample</span></div>
  <div class="c-staff-teaser__staff-title">Member-at-Large, Vice Chair</div>
</article>
<article class="c-staff-teaser">
  <div class="c-staff-teaser__title"><span>Pat Student</span></div>
  <div class="c-staff-teaser__staff-title">Student Representative</div>
</article>
</body></html>`;

describe('parseVaFairfaxSchoolBoardHtml', () => {
  it('extracts sitting elected Fairfax School Board members and excludes the Student Representative', () => {
    const parsed = parseVaFairfaxSchoolBoardHtml(SAMPLE_HTML, {
      sourceUrl: VA_FAIRFAX_SCHOOL_BOARD_URL,
      readOn: '2026-12-23',
    });
    expect(parsed).not.toBeNull();
    expect(parsed?.unread).toEqual([]);
    expect(parsed?.rows.map((r) => [r.seat, r.holder?.full, r.role])).toEqual([
      ['At-Large', 'Robert Sample', 'Vice Chair'],
      ['Braddock District', 'Alice Example', 'Chair'],
    ]);
    const clean = cleanRows(parsed?.rows ?? []);
    expect(clean.droppedContact).toBe(0);
    expect(clean.rows.some((r) => rowCarriesContact(r))).toBe(false);
  });
});
