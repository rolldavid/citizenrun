import { describe, expect, it } from 'vitest';
import {
  WI_FLORENCE_TOWN_PAGES,
  parseWiFlorenceTownPageHtml,
  parseWiTypeANoticeText,
  preferDatedWiNoticeRows,
} from './wi-local-board-pages.ts';

describe('Wisconsin Florence County town pages and Type A notice guards', () => {
  it('parses Florence County town pages, excludes appointed staff, drops contacts, and holds on April 20, 2027', () => {
    const html = `
      <main>
        <table>
          <tr><td>Town Chairman</td><td>Avery Sample</td><td>100 Forest Rd</td><td>715-555-0101</td></tr>
          <tr><td>Supervisor 1</td><td>Jordan Example</td><td>200 Cedar Ln</td><td>715-555-0102</td></tr>
          <tr><td>Supervisor 2</td><td>Casey Fixture</td><td>300 Birch Ave</td><td>715-555-0103</td></tr>
          <tr><td>Town Clerk</td><td>Morgan Staff</td><td>400 Maple St</td><td>715-555-0104</td></tr>
        </table>
      </main>
    `;

    const active = parseWiFlorenceTownPageHtml(html, {
      townName: 'Aurora',
      sourceUrl: WI_FLORENCE_TOWN_PAGES.towns[0].url,
      readOn: '2026-12-29',
    });
    expect(active.map((r) => [r.unit.name, r.officeTitle, r.role, r.holder?.full])).toEqual([
      ['Aurora', 'Town Board Chair', 'Chair', 'Avery Sample'],
      ['Aurora', 'Supervisor', null, 'Jordan Example'],
      ['Aurora', 'Supervisor', null, 'Casey Fixture'],
    ]);
    expect(JSON.stringify(active)).not.toContain('Morgan Staff');
    expect(JSON.stringify(active)).not.toContain('100 Forest Rd');
    expect(JSON.stringify(active)).not.toContain('555-0101');

    // Undated town pages stop on April 20, 2027 (post-April 6 election turnover).
    const held = parseWiFlorenceTownPageHtml(html, {
      townName: 'Aurora',
      sourceUrl: WI_FLORENCE_TOWN_PAGES.towns[0].url,
      readOn: '2027-04-20',
    });
    expect(held).toEqual([]);
  });

  it('gives dated Type A Spring Election 2027 notices precedence over undated town pages and stops on April 20, 2027', () => {
    const undated = parseWiFlorenceTownPageHtml(
      `<table><tr><td>Town Chairman</td><td>Old Undated</td></tr></table>`,
      {
        townName: 'Green Lake',
        sourceUrl: 'https://townofgreenlake.gov/town-board/',
        readOn: '2026-12-29',
      },
    );

    const noticeText = `
      NOTICE OF SPRING ELECTION - APRIL 6, 2027
      Town Board Chairperson - Riley Current
      Town Board Supervisor 1 - Quinn Second
      Town Board Supervisor 2 - Taylor Third
    `;
    const noticeRows = parseWiTypeANoticeText(noticeText, {
      directory: 'wi-type-a-notices',
      unitName: 'Green Lake',
      unitKind: 'town',
      county: 'Green Lake',
      noticeDate: '2026-11-18',
      sourceUrl: 'https://townofgreenlake.gov/type-a-notice-for-spring-election-on-april-6-2027/',
      readOn: '2026-12-29',
    });
    expect(noticeRows).toHaveLength(3);

    const merged = preferDatedWiNoticeRows(undated, noticeRows);
    expect(merged).toHaveLength(3);
    expect(merged.find((r) => r.officeTitle === 'Town Board Chair')?.holder?.full).toBe(
      'Riley Current',
    );
    expect(JSON.stringify(merged)).not.toContain('Old Undated');

    const heldNotice = parseWiTypeANoticeText(noticeText, {
      directory: 'wi-type-a-notices',
      unitName: 'Green Lake',
      unitKind: 'town',
      county: 'Green Lake',
      noticeDate: '2026-11-18',
      sourceUrl: 'https://townofgreenlake.gov/type-a-notice-for-spring-election-on-april-6-2027/',
      readOn: '2027-04-20',
    });
    expect(heldNotice).toEqual([]);
  });
});
