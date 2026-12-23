import { describe, expect, it } from 'vitest';
import { OR_JUDGES_PAGE_URL, parseOrJudgesJson } from './or-judges.ts';

describe('or-judges', () => {
  it('parses Supreme, Court of Appeals, Tax Regular Division, and Circuit judges while skipping Tax Magistrates', () => {
    const payload = JSON.stringify({
      value: [
        {
          Title: 'Holloway',
          FirstName: 'Avery',
          Middle_x0020_Initial: 'M',
          Suffix: null,
          Category: 'Supreme',
          Job_x0020_Title: 'Supreme Court Chief Justice',
          Judicial_x0020_District: null,
          Position: 1,
          Term_x0020_Expires: '2031-01-06T08:00:00Z',
        },
        {
          Title: 'Kessler',
          FirstName: 'Jordan',
          Middle_x0020_Initial: null,
          Suffix: 'Jr.',
          Category: 'COA',
          Job_x0020_Title: 'COA Judge',
          Judicial_x0020_District: null,
          Position: 4,
          Term_x0020_Expires: '2029-01-01T08:00:00Z',
        },
        {
          Title: 'Mercer',
          FirstName: 'Robin',
          Middle_x0020_Initial: 'T',
          Suffix: null,
          Category: 'Tax',
          Job_x0020_Title: 'Tax Court Judge',
          Judicial_x0020_District: null,
          Position: null,
          Term_x0020_Expires: '2031-01-06T08:00:00Z',
        },
        {
          Title: 'Vance',
          FirstName: 'Taylor',
          Middle_x0020_Initial: null,
          Suffix: null,
          Category: 'Tax',
          Job_x0020_Title: 'Tax Court Magistrate',
          Judicial_x0020_District: null,
          Position: null,
          Term_x0020_Expires: null,
        },
        {
          Title: 'Whitaker',
          FirstName: 'Casey',
          Middle_x0020_Initial: 'B',
          Suffix: null,
          Category: 'Circuit Court',
          Job_x0020_Title: 'Circuit Court Presiding Judge',
          Judicial_x0020_District: '27',
          Position: 2,
          Term_x0020_Expires: '2029-01-01T08:00:00Z',
        },
      ],
    });

    const result = parseOrJudgesJson(payload, {
      sourceUrl: OR_JUDGES_PAGE_URL,
      readOn: '2026-12-22',
    });
    expect(result).not.toBeNull();
    expect(result?.unread).toEqual([]);
    expect(result?.rows).toHaveLength(4);
    expect(result?.rows.map((r) => [r.officeTitle, r.holder?.full, r.termEnd])).toEqual([
      [
        'Judge of the Circuit Court, Twenty-Seventh Judicial District',
        'Casey B. Whitaker',
        '2029-01-01',
      ],
      ['Judge of the Oregon Court of Appeals', 'Jordan Kessler, Jr.', '2029-01-01'],
      ['Judge of the Oregon Tax Court', 'Robin T. Mercer', '2031-01-06'],
      ['Justice of the Oregon Supreme Court', 'Avery M. Holloway', '2031-01-06'],
    ]);
  });

  it('returns null for malformed JSON or invalid date', () => {
    expect(
      parseOrJudgesJson('{bad', { sourceUrl: OR_JUDGES_PAGE_URL, readOn: '2026-12-22' }),
    ).toBeNull();
    expect(
      parseOrJudgesJson('{"value":[]}', { sourceUrl: OR_JUDGES_PAGE_URL, readOn: 'bad-date' }),
    ).toBeNull();
  });
});
