import { describe, expect, it } from 'vitest';
import {
  SD_TRIPP_MINUTES_INDEX_URL,
  discoverBondMinutesLinks,
  isInBondMinutesWindow,
  parseSdTownshipBondMinutes,
} from './sd-tripp-bond-minutes.ts';

const DAY = '2026-12-29';

describe('South Dakota Tripp County township bond minutes reader', () => {
  it('filters minutes links to the annual April 1 - June 10 bond window and orders newest first', () => {
    expect(isInBondMinutesWindow('2026-03-31')).toBe(false);
    expect(isInBondMinutesWindow('2026-04-01')).toBe(true);
    expect(isInBondMinutesWindow('2026-04-28')).toBe(true);
    expect(isInBondMinutesWindow('2026-06-10')).toBe(true);
    expect(isInBondMinutesWindow('2026-06-11')).toBe(false);

    const html = `
      <html><body>
        <a href="/uploads/tripp_county_minute_3-10-26.pdf">March 10, 2026</a>
        <a href="/uploads/tripp_county_minute_4-28-26.pdf">April 28, 2026</a>
        <a href="/uploads/tripp_county_minute_5-12-27.pdf">May 12, 2027</a>
        <a href="/uploads/tripp_county_minute_6-23-26.pdf">June 23, 2026</a>
      </body></html>
    `;
    const links = discoverBondMinutesLinks(html, SD_TRIPP_MINUTES_INDEX_URL, 2026);
    expect(links).toEqual([
      {
        url: 'https://trippcounty.us/uploads/tripp_county_minute_5-12-27.pdf',
        minutesDate: '2027-05-12',
      },
      {
        url: 'https://trippcounty.us/uploads/tripp_county_minute_4-28-26.pdf',
        minutesDate: '2026-04-28',
      },
    ]);
  });

  it('parses Treasurer and Clerk bonds, preserves dual Clerk/Treasurer holders, and skips unorganized townships', () => {
    const lines = [
      'TRIPP COUNTY BOARD OF COMMISSIONERS - APRIL 28, 2026',
      'The Board approved the following Twp Bonds for 2026:',
      'Treasurer $20,000.00 Bonds: Alex Prairie, Banner Twp; Bailey Plains, Beaver Creek Twp; Casey Dakota, Wright Twp.',
      'Clerk Bonds: Alex Prairie, Banner Twp; Devin Creek, Beaver Creek Twp; Morgan Grass, Gassman Twp.',
      'Motion carried, all voting aye.',
    ];
    const parsed = parseSdTownshipBondMinutes(lines, {
      sourceUrl: 'https://trippcounty.us/uploads/tripp_county_minute_4-28-26.pdf',
      readOn: DAY,
      minutesDate: '2026-04-28',
    });
    // Alex Prairie holds BOTH Treasurer and Clerk in Banner Township -> both rows kept; Wright & Gassman skipped.
    expect(parsed.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full, r.asOf])).toEqual([
      ['Banner', 'Treasurer', 'Alex Prairie', '2026-04-28'],
      ['Beaver Creek', 'Treasurer', 'Bailey Plains', '2026-04-28'],
      ['Banner', 'Clerk', 'Alex Prairie', '2026-04-28'],
      ['Beaver Creek', 'Clerk', 'Devin Creek', '2026-04-28'],
    ]);
  });

  it('supports McCook County CLERK:/TREASURER: bond minutes format and ignores minutes without Twp and Bonds', () => {
    const noBonds = parseSdTownshipBondMinutes(
      ['Road bids opened for Highway 18. Motion carried.'],
      {
        sourceUrl: 'https://trippcounty.us/uploads/tripp_county_minute_4-14-26.pdf',
        readOn: DAY,
        minutesDate: '2026-04-14',
      },
    );
    expect(noBonds.rows).toEqual([]);

    const mcCook = parseSdTownshipBondMinutes(
      [
        'Township Bonds Approved:',
        'CLERK: Riley Ridge, Benton Twp; Quinn Meadow, Brookfield Twp.',
        'TREASURER: Riley Ridge, Benton Twp; Jordan Vale, Brookfield Twp.',
      ],
      {
        sourceUrl:
          'https://mccookcountysd.gov/wp-content/uploads/2026/05/April-28-2026-minutes.pdf',
        readOn: DAY,
        minutesDate: '2026-04-28',
        county: 'McCook County',
      },
    );
    expect(mcCook.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full])).toEqual([
      ['Benton', 'Clerk', 'Riley Ridge'],
      ['Brookfield', 'Clerk', 'Quinn Meadow'],
      ['Benton', 'Treasurer', 'Riley Ridge'],
      ['Brookfield', 'Treasurer', 'Jordan Vale'],
    ]);
  });
});
