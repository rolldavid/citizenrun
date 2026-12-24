import { describe, expect, it } from 'vitest';
import { cleanRows, rowCarriesContact } from './types.ts';
import {
  MD_MONTGOMERY_SCHOOL_BOARD_URL,
  parseMdMontgomerySchoolBoardHtml,
} from './md-montgomery-school-board.ts';

const SAMPLE_HTML = `<!doctype html><html><body>
<div class="col-4">
  <p class="text-center"><strong><a href="/boe/members/#atlarge"><strong>Alice Example</strong></a><br/>President</strong><br/>At Large</p>
</div>
<div class="col-4">
  <p class="text-center"><a href="/boe/members/#district3"><strong>Dr. Robert Sample</strong></a><br/><strong>Vice President</strong><br/>District 3</p>
</div>
<div class="col-4">
  <p class="text-center"><a href="/boe/members/#smob"><strong>Pat Student</strong></a><br/>Student Member</p>
</div>
</body></html>`;

describe('parseMdMontgomerySchoolBoardHtml', () => {
  it('extracts voter-elected Montgomery County Board of Education members and excludes SMOB', () => {
    const parsed = parseMdMontgomerySchoolBoardHtml(SAMPLE_HTML, {
      sourceUrl: MD_MONTGOMERY_SCHOOL_BOARD_URL,
      readOn: '2026-12-23',
    });
    expect(parsed).not.toBeNull();
    expect(parsed?.unread).toEqual([]);
    expect(parsed?.rows.map((r) => [r.seat, r.holder?.full, r.role])).toEqual([
      ['At-Large', 'Alice Example', 'President'],
      ['District 3', 'Robert Sample', 'Vice President'],
    ]);
    const clean = cleanRows(parsed?.rows ?? []);
    expect(clean.droppedContact).toBe(0);
    expect(clean.rows.some((r) => rowCarriesContact(r))).toBe(false);
  });
});
