import { describe, expect, it } from 'vitest';
import {
  NY_SYRACUSE_SCHOOL_BOARD_URL,
  parseNySyracuseSchoolBoardHtml,
} from './ny-syracuse-school-board.ts';

const SAMPLE_HTML = `<!doctype html>
<html>
  <body>
    <div class="ss-im-icon-wrapper ss-flex-4">
      <button class="ss-im-link ss-lightbox-link ss-button">
        <h3 class="ss-icon-title">President Jordan Sample</h3>
        <div class="ss-icon-text">Term: 01/01/24 - 12/31/27</div>
      </button>
      <div class="ss-hidden-lightbox-content">
        <p>Address: 123 Main St, Syracuse, NY 13201</p>
        <p>Email: jordan.sample@example.invalid</p>
        <p>Phone: (315) 555-0101</p>
      </div>
    </div>
    <div class="ss-im-icon-wrapper ss-flex-4">
      <button class="ss-im-link ss-lightbox-link ss-button">
        <h3 class="ss-icon-title">Vice President Avery Example</h3>
        <div class="ss-icon-text">Term: 01/01/24 - 12/31/27</div>
      </button>
    </div>
    <div class="ss-im-icon-wrapper ss-flex-4">
      <button class="ss-im-link ss-lightbox-link ss-button">
        <h3 class="ss-icon-title">Commissioner Casey Placeholder</h3>
        <div class="ss-icon-text">Term: 03/20/26 - 12/31/26</div>
      </button>
    </div>
    <div class="ss-im-icon-wrapper ss-flex-4">
      <button class="ss-im-link ss-lightbox-link ss-button">
        <h3 class="ss-icon-title">Commissioner Morgan Fiction</h3>
        <div class="ss-icon-text">Term: 01/01/26 - 12/31/29</div>
      </button>
    </div>
    <div class="ss-im-icon-wrapper ss-flex-4">
      <button class="ss-im-link ss-lightbox-link ss-button">
        <h3 class="ss-icon-title">Commissioner Taylor Demo</h3>
        <div class="ss-icon-text">Term: 01/01/24 - 12/31/27</div>
      </button>
    </div>
    <div class="ss-im-icon-wrapper ss-flex-4">
      <button class="ss-im-link ss-lightbox-link ss-button">
        <h3 class="ss-icon-title">Student Board Representative Pat Student</h3>
      </button>
    </div>
    <div class="ss-im-icon-wrapper ss-flex-4">
      <button class="ss-im-link ss-lightbox-link ss-button">
        <h3 class="ss-icon-title">Robin Superintendent, Superintendent</h3>
      </button>
    </div>
  </body>
</html>`;

describe('Syracuse City School District Board of Education parser', () => {
  it('parses commissioners with printed term start/end dates and skips students and contact modals', () => {
    const parsed = parseNySyracuseSchoolBoardHtml(SAMPLE_HTML, {
      sourceUrl: NY_SYRACUSE_SCHOOL_BOARD_URL,
      readOn: '2026-12-29',
    });
    expect(parsed).not.toBeNull();
    expect(parsed?.unread).toEqual([]);
    expect(parsed?.rows).toHaveLength(5);

    const byName = new Map(parsed?.rows.map((r) => [r.holder?.full ?? '', r]));
    expect(byName.get('Jordan Sample')).toMatchObject({
      role: 'President',
      termStart: '2024-01-01',
      termEnd: '2027-12-31',
      officeTitle: 'Syracuse City School District Board of Education',
    });
    expect(byName.get('Avery Example')).toMatchObject({
      role: 'Vice President',
      termStart: '2024-01-01',
      termEnd: '2027-12-31',
    });
    // Seat ending December 31, 2026 carries exact printed termEnd so it expires on handover.
    expect(byName.get('Casey Placeholder')).toMatchObject({
      role: 'Commissioner',
      termStart: '2026-03-20',
      termEnd: '2026-12-31',
    });
    expect(byName.get('Morgan Fiction')).toMatchObject({
      role: 'Commissioner',
      termStart: '2026-01-01',
      termEnd: '2029-12-31',
    });
    expect(byName.has('Pat Student')).toBe(false);
    expect(byName.has('Robin Superintendent')).toBe(false);
    // Lightbox contact info must never leak into quotes.
    for (const row of parsed?.rows ?? []) {
      expect(row.quote).not.toContain('example.invalid');
      expect(row.quote).not.toContain('555-0101');
      expect(row.quote).not.toContain('123 Main St');
    }
  });
});
