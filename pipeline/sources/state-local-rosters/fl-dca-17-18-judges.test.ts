import { describe, expect, it } from 'vitest';
import { parseFl17CirJudgesHtml } from './fl-17cir-judges.ts';
import { parseFl18CirJudgesLines } from './fl-18cir-judges.ts';
import { parseFlDcaJudgesHtml } from './fl-dca-judges.ts';

describe('fl-dca-judges, fl-17cir-judges, and fl-18cir-judges', () => {
  it('extracts sitting DCA judges from __NEXT_DATA__ while excluding former, previous, senior, and all-judges subtrees', () => {
    const nextData = {
      props: {
        pageProps: {
          navigation: [
            { title: 'Chief Judge Ada Example', url: '/Judges/Chief-Judge-Ada-Example' },
            { title: 'Judge Bo Sample', url: '/Judges/Judge-Bo-Sample' },
            {
              title: 'Former Judges',
              url: '/Judges/former-judges',
              children: [
                { title: 'Judge Former One (2018-2026)', url: '/Judges/Judge-Former-One' },
              ],
            },
            {
              title: 'Previous Judges',
              url: '/Judges/previous-judges',
              children: [{ title: 'Judge Prev Two', url: '/Judges/Judge-Prev-Two' }],
            },
            {
              title: 'Senior Judges',
              url: '/Judges/senior-judges',
              children: [{ title: 'Judge Senior Three', url: '/Judges/Judge-Senior-Three' }],
            },
            {
              title: 'All Judges',
              url: '/Judges/all-judges',
              children: [{ title: 'Judge Historical Four', url: '/Judges/Judge-Historical-Four' }],
            },
          ],
          'judges-page-section': {
            links: [{ title: 'Judge Section Five', url: '/Judges/Judge-Section-Five' }],
          },
        },
      },
    };
    const html = `<html><body><script id="__NEXT_DATA__" type="application/json">${JSON.stringify(nextData)}</script></body></html>`;
    const parsed = parseFlDcaJudgesHtml(html, {
      district: 4,
      sourceUrl: 'https://4dca.flcourts.gov/Judges',
      readOn: '2026-12-30',
    });

    expect(parsed).not.toBeNull();
    expect(parsed?.rows.map((r) => [r.officeTitle, r.holder?.full, r.role])).toEqual([
      ['Judge of the District Court of Appeal, Fourth District', 'Ada Example', 'Chief Judge'],
      ['Judge of the District Court of Appeal, Fourth District', 'Bo Sample', 'Judge'],
    ]);
  });

  it('parses Broward SOE Circuit 17 and Broward County Court judge groups and drops contact info', () => {
    const html = `
      <table>
        <tr><td>Circuit Judge, 17th Judicial Circuit - Group 1</td><td>Casey North 954-555-0101</td><td>Term Ends: 2029-01-02</td></tr>
        <tr><td>Circuit Judge Group 58</td><td>Dana South dana@example.invalid</td><td></td></tr>
        <tr><td>County Court Judge - Group 12</td><td>Eli East 100 Main Street</td><td></td></tr>
      </table>
    `;
    const parsed = parseFl17CirJudgesHtml(html, {
      sourceUrl: 'https://browardvotes.gov/candidates/elected-officials',
      readOn: '2026-12-30',
    });
    expect(parsed).not.toBeNull();
    expect(parsed?.rows.map((r) => [r.officeTitle, r.seat, r.holder?.full, r.unit.name])).toEqual([
      ['Circuit Judge, Judicial Circuit 17', 'Group 1', 'Casey North', 'Florida'],
      ['Circuit Judge, Judicial Circuit 17', 'Group 58', 'Dana South', 'Florida'],
      ['County Court Judge, Broward County', 'Group 12', 'Eli East', 'Broward County'],
    ]);
  });

  it('parses Circuit 18 Judgepublic PDF lines with DESG column and excludes senior/magistrate sections', () => {
    const parsed = parseFl18CirJudgesLines(
      [
        'EIGHTEENTH JUDICIAL CIRCUIT JUDGES - Revised 09-28-2026',
        'CIRCUIT JUDGES',
        'Judge | DESG | Judicial Assistant | Phone',
        'Example, Fran | 14 | JA Skip | 321-555-0101',
        'BREVARD COUNTY JUDGES',
        'Sample, Gale | 5 | JA Skip | 321-555-0102',
        'SEMINOLE COUNTY JUDGES',
        'Cedar, Hannah | 2 | JA Skip | 407-555-0103',
        'SENIOR JUDGES',
        'Old, Retired | 99 | JA Skip | 407-555-0104',
      ],
      {
        sourceUrl: 'https://flcourts18.org/docs/cir/Judgepublic.pdf',
        readOn: '2026-12-30',
      },
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.rows.map((r) => [r.officeTitle, r.seat, r.holder?.full, r.asOf])).toEqual([
      ['Circuit Judge, Judicial Circuit 18', 'Group 14', 'Fran Example', '2026-09-28'],
      ['County Court Judge, Brevard County', 'Group 5', 'Gale Sample', '2026-09-28'],
      ['County Court Judge, Seminole County', 'Group 2', 'Hannah Cedar', '2026-09-28'],
    ]);
  });
});
