import { describe, expect, it } from 'vitest';
import {
  MN_PAPER_TOWN_NOTICES,
  POPE_COUNTY_TOWNS,
  SOURCE_IDS,
  WABASHA_COUNTY_TOWNS,
  discoverLakeCityGraphicNoticeUrls,
  parseLakeCityGraphicPage,
  parseLakeCityGraphicSlugDate,
  parsePopeTribunePosts,
} from './mn-paper-town-notices.ts';

describe('mn-paper-town-notices', () => {
  it('uses a source key outside the fixed mn-NNNNN-townships county register pattern', () => {
    expect(SOURCE_IDS).toEqual(['mn-paper-town-notices']);
    expect(/^mn-\d{5}-townships$/u.test(MN_PAPER_TOWN_NOTICES.key)).toBe(false);
    expect(POPE_COUNTY_TOWNS.size).toBe(15);
    expect(WABASHA_COUNTY_TOWNS.size).toBe(7);
  });

  it('holds pre-March-10-2026 Pope notices, keeps post-election clerks, and prefers the newest clerk', () => {
    const posts = [
      {
        date: '2026-03-02T10:00:00',
        link: 'https://pctribune.com/2026/03/02/barsness-township-notice/',
        title: { rendered: 'Barsness Township Notice of Annual Election' },
        content: { rendered: '<p>Notice of election. Signed: Old Barsness, Clerk.</p>' },
      },
      {
        date: '2026-03-02T10:00:00',
        link: 'https://pctribune.com/2026/03/02/nora-township-notice/',
        title: { rendered: 'Nora Township Notice' },
        content: { rendered: '<p>Clerk: Former Nora.</p>' },
      },
      {
        date: '2026-04-15T10:00:00',
        link: 'https://pctribune.com/2026/04/15/ben-wade-township-notice/',
        title: { rendered: 'Ben Wade Township Notice' },
        content: { rendered: '<p>Meeting notice. Earlier Clerk, Clerk.</p>' },
      },
      {
        date: '2026-12-21T10:00:00',
        link: 'https://pctribune.com/2026/12/21/ben-wade-township-notice/',
        title: { rendered: 'Ben Wade Township Notice of Filing' },
        content: { rendered: '<p>Filing opens December 29. Sarah Nelson, Town Clerk.</p>' },
      },
      {
        date: '2026-12-21T10:00:00',
        link: 'https://pctribune.com/2026/12/21/white-bear-lake-township-notice/',
        title: { rendered: 'White Bear Lake Township Notice' },
        content: {
          rendered:
            '<p>Deputy Clerk: Ignore Deputy. Please contact Clerk: Thomas Baker at 320-555-0199.</p>',
        },
      },
    ];

    const result = parsePopeTribunePosts(JSON.stringify(posts), '2026-12-26');
    expect(result.heldCount).toBe(2);
    expect(
      result.rows.map((r) => [
        r.unit.county,
        r.unit.name,
        r.officeTitle,
        r.holder?.full,
        r.termEnd,
        r.asOf,
      ]),
    ).toEqual([
      ['Pope', 'Ben Wade', 'Clerk', 'Sarah Nelson', '2028-03-14', '2026-12-21'],
      ['Pope', 'White Bear Lake', 'Clerk', 'Thomas Baker', '2028-03-14', '2026-12-21'],
    ]);
  });

  it('extracts Wabasha clerks including Gillford (Name, Clerk) and Pepin while skipping Goodhue towns', () => {
    const html = `
      <main>
        <h3>GILLFORD TOWNSHIP</h3>
        <p>Notice of filing for annual township election. Mary Peterson, Clerk.</p>
        <h3>PEPIN TOWNSHIP</h3>
        <p>Notice of annual filing. Clerk: Daniel Olson.</p>
        <h3>MAZEPPA TOWNSHIP</h3>
        <p>Annual notice of filing. Submitted by Karen Miller, Township Clerk.</p>
        <h3>FLORENCE TOWNSHIP</h3>
        <p>Goodhue County neighbor on the same page. James Goodhue, Clerk.</p>
      </main>
    `;

    const result = parseLakeCityGraphicPage(
      html,
      'https://www.lakecitygraphic.com/public-notices/township-notices-december-24-2026-edition',
      '2026-12-24',
      '2026-12-26',
    );

    expect(result.rows.map((r) => [r.unit.county, r.unit.name, r.holder?.full, r.termEnd])).toEqual(
      [
        ['Wabasha', 'Gillford', 'Mary Peterson', '2028-03-14'],
        ['Wabasha', 'Mazeppa', 'Karen Miller', '2028-03-14'],
        ['Wabasha', 'Pepin', 'Daniel Olson', '2028-03-14'],
      ],
    );
    // Goodhue County town on the same page is never emitted under Wabasha County.
    expect(result.rows.some((r) => r.unit.name === 'Florence')).toBe(false);
  });

  it('holds Lake City Graphic pages printed before 2026-03-10 and parses issue slug dates', () => {
    expect(
      parseLakeCityGraphicSlugDate(
        'https://www.lakecitygraphic.com/public-notices/township-notices-december-17-2026-issue',
      ),
    ).toBe('2026-12-17');

    const indexHtml = `
      <a href="/public-notices/township-notices-march-5-2026-issue">Old</a>
      <a href="/public-notices/township-notices-december-17-2026-issue">Dec 17</a>
      <a href="/public-notices/township-notices-december-24-2026-edition">Dec 24</a>
    `;
    expect(discoverLakeCityGraphicNoticeUrls(indexHtml)).toEqual([
      {
        url: 'https://www.lakecitygraphic.com/public-notices/township-notices-december-17-2026-issue',
        publishedDate: '2026-12-17',
      },
      {
        url: 'https://www.lakecitygraphic.com/public-notices/township-notices-december-24-2026-edition',
        publishedDate: '2026-12-24',
      },
    ]);

    const preElection = parseLakeCityGraphicPage(
      '<h3>PEPIN TOWNSHIP</h3><p>Daniel Olson, Clerk.</p>',
      'https://www.lakecitygraphic.com/public-notices/township-notices-march-5-2026-issue',
      '2026-03-05',
      '2026-12-26',
    );
    expect(preElection.rows).toEqual([]);
    expect(preElection.heldCount).toBe(1);
  });
});
