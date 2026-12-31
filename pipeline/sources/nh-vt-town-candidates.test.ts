import { describe, expect, it } from 'vitest';
import {
  NH_MARCH_TOWN_WATCH_PAGES,
  VT_MARCH_TOWN_WATCH_PAGES,
  nhVtContestKey,
  parseNhVtTownCandidatesHtml,
  parseNhVtTownCandidatesText,
} from './nh-vt-town-candidates.ts';

describe('nh-vt-town-candidates (DN-49)', () => {
  it('keeps 1-year, 2-year, and 3-year terms of the same office as DISTINCT contests and ignores floor-vote/empty offices', () => {
    const ballotText = `
      OFFICIAL SAMPLE BALLOT — TOWN OF SAMPLE, NH — MARCH 9, 2027
      Town Clerk phone: 603-555-0188 clerk@sample-town.nh.gov 10 Main Street

      Selectboard - 3-Year Term
      Vote for not more than 2
      Alex Sample
      Jordan Example
      Taylor Test
      Write-in

      Selectboard - 1-Year Unexpired Term
      Vote for 1
      Morgan Demo

      Library Trustee - 2-Year Term
      Vote for 1
      Casey Specimen

      School Board - 3-Year Term
      Vote for not more than 2
      Riley Alpha
      Quinn Beta

      Fence Viewer (elected from the floor)
      Tree Warden - floor vote at town meeting

      Supervisor of the Checklist - 6-Year Term
      Vote for 1
      No candidates filed
    `;

    const parsed = parseNhVtTownCandidatesText(ballotText);

    expect(parsed.contests).toEqual([
      {
        contestKey: nhVtContestKey('Selectboard', 3),
        officeTitle: 'Selectboard',
        termYears: 3,
        voteFor: 2,
        candidates: ['Alex Sample', 'Jordan Example', 'Taylor Test'],
      },
      {
        contestKey: nhVtContestKey('Selectboard', 1),
        officeTitle: 'Selectboard',
        termYears: 1,
        voteFor: 1,
        candidates: ['Morgan Demo'],
      },
      {
        contestKey: nhVtContestKey('Library Trustee', 2),
        officeTitle: 'Library Trustee',
        termYears: 2,
        voteFor: 1,
        candidates: ['Casey Specimen'],
      },
      {
        contestKey: nhVtContestKey('School Board', 3),
        officeTitle: 'School Board',
        termYears: 3,
        voteFor: 2,
        candidates: ['Riley Alpha', 'Quinn Beta'],
      },
    ]);

    // 1-year and 3-year Selectboard contests must have strictly distinct contest keys.
    expect(parsed.contests[0]?.contestKey).not.toBe(parsed.contests[1]?.contestKey);
    expect(parsed.contests[0]?.contestKey).toBe('selectboard|term:3y');
    expect(parsed.contests[1]?.contestKey).toBe('selectboard|term:1y');

    // Empty offices with no printed candidate names are NOT emitted as contests.
    expect(parsed.emptyOffices).toEqual(['Supervisor of the Checklist (6-Year Term)']);
    // Floor-vote offices are ignored and never emitted.
    expect(parsed.contests.some((c) => /fence|tree/iu.test(c.officeTitle))).toBe(false);
  });

  it('parses structured NH/VT HTML candidate tables (Derry / Newmarket / Hardwick pattern) and drops floor-vote offices', () => {
    const html = `
      <html><body>
        <h1>Candidates for the 2027 Town Election</h1>
        <table>
          <tr><th>Office</th><th>Term</th><th>Openings</th><th>Filings</th></tr>
          <tr><td>Town Councilor</td><td>3-Year Term</td><td>2 openings</td><td>Alex Sample; Jordan Example</td></tr>
          <tr><td>Town Councilor</td><td>1-Year Term</td><td>1 opening</td><td>Taylor Test</td></tr>
          <tr><td>Moderator</td><td>2-Year Term</td><td>1 opening</td><td>Declared</td></tr>
          <tr><td>Constable</td><td>1-Year Term</td><td>Elected from the floor</td><td></td></tr>
        </table>
      </body></html>
    `;
    const parsed = parseNhVtTownCandidatesHtml(html);
    expect(parsed.contests).toEqual([
      {
        contestKey: 'town-councilor|term:3y',
        officeTitle: 'Town Councilor',
        termYears: 3,
        voteFor: 2,
        candidates: ['Alex Sample', 'Jordan Example'],
      },
      {
        contestKey: 'town-councilor|term:1y',
        officeTitle: 'Town Councilor',
        termYears: 1,
        voteFor: 1,
        candidates: ['Taylor Test'],
      },
    ]);
    expect(parsed.skippedFloorVoteOffices).toEqual(['Constable (1-Year Term)']);
    expect(parsed.emptyOffices).toEqual(['Moderator (2-Year Term)']);
  });

  it('registers verified NH (Jan 20-29) and VT (closes Jan 25) town watch pages and excludes Stowe', () => {
    expect(NH_MARCH_TOWN_WATCH_PAGES.map((p) => p.registryKey)).toEqual(
      expect.arrayContaining([
        'nh-derry-town-clerk',
        'nh-windham-town-clerk',
        'nh-strafford-town-clerk',
        'nh-rollinsford-town-clerk',
        'nh-newmarket-town-clerk',
        'nh-hampstead-town-clerk',
        'nh-bradford-town-clerk',
        'nh-greenfield-town-clerk',
        'nh-middleton-town-clerk',
      ]),
    );
    expect(
      NH_MARCH_TOWN_WATCH_PAGES.every(
        (p) => p.filingOpens === '2027-01-20' && p.filingCloses === '2027-01-29',
      ),
    ).toBe(true);

    expect(VT_MARCH_TOWN_WATCH_PAGES.map((p) => p.registryKey)).toEqual(
      expect.arrayContaining([
        'vt-hardwick-town-clerk',
        'vt-fair-haven-town-clerk',
        'vt-moretown-town-clerk',
        'vt-brattleboro-town-clerk',
      ]),
    );
    expect(VT_MARCH_TOWN_WATCH_PAGES.every((p) => p.filingCloses === '2027-01-25')).toBe(true);
    expect(VT_MARCH_TOWN_WATCH_PAGES.some((p) => /stowe/iu.test(p.url))).toBe(false);
  });
});
