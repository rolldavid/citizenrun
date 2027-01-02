import { describe, expect, it } from 'vitest';
import { NameIndex, OwnSiteFormatError } from '../common.ts';
import type { NativeContext } from './common.ts';
import { parseRollCalls, parseWvVoteLinks, wvVotesListingUrl } from './wv-votes.ts';

const HOUSE_ORG = 'ocd-organization/00000000-0000-4000-8000-000000008101';
const SENATE_ORG = 'ocd-organization/00000000-0000-4000-8000-000000008102';
const DEL_A = 'ocd-person/00000000-0000-4000-8000-000000008201';
const DEL_B = 'ocd-person/00000000-0000-4000-8000-000000008202';
const DEL_C = 'ocd-person/00000000-0000-4000-8000-000000008203';
const SEN_A = 'ocd-person/00000000-0000-4000-8000-000000008204';
const SEN_B = 'ocd-person/00000000-0000-4000-8000-000000008205';

function makeContext(from?: string): NativeContext {
  const names = new NameIndex({
    dumpLinks: [],
    aliases: [],
    memberships: new Map([
      [DEL_A, [{ orgId: HOUSE_ORG, start: '2027-01-13', end: null }]],
      [DEL_B, [{ orgId: HOUSE_ORG, start: '2027-01-13', end: null }]],
      [DEL_C, [{ orgId: HOUSE_ORG, start: '2027-01-13', end: null }]],
      [SEN_A, [{ orgId: SENATE_ORG, start: '2027-01-13', end: null }]],
      [SEN_B, [{ orgId: SENATE_ORG, start: '2027-01-13', end: null }]],
    ]),
    roster: [
      { personId: DEL_A, orgId: HOUSE_ORG, name: 'Alex Aldridge', familyName: 'Aldridge' },
      { personId: DEL_B, orgId: HOUSE_ORG, name: 'Morgan Halstead', familyName: 'Halstead' },
      { personId: DEL_C, orgId: HOUSE_ORG, name: 'Taylor Hollis', familyName: 'Hollis' },
      { personId: SEN_A, orgId: SENATE_ORG, name: 'Jordan Mercer', familyName: 'Mercer' },
      { personId: SEN_B, orgId: SENATE_ORG, name: 'Casey Prescott', familyName: 'Prescott' },
    ],
  });
  return {
    chambers: { 'wv-house': HOUSE_ORG, 'wv-senate': SENATE_ORG },
    sessions: [{ id: 'sess-2027', identifier: '2027', start: '2027-01-13', end: '2027-03-13' }],
    bills: new Map([
      ['sess-2027|SB 155', 'ocd-bill/00000000-0000-4000-8000-000000008301'],
      ['sess-2027|SB 4', 'ocd-bill/00000000-0000-4000-8000-000000008302'],
    ]),
    names,
    ...(from === undefined ? {} : { from }),
  };
}

const SENATE_LINES = [
  'Saturday, February 20, 2027\t8:21 PM',
  'West Virginia Senate',
  'Roll Call',
  'SB 4',
  'Relating to synthetic civic modernization',
  'Yea: 1\tNay: 1\tAbsent: 0\tExcused: 0',
  'Y\tMERCER\tN\tPRESCOTT',
  'Recede and Pass',
  'SEQ. NO. 0012.\tRCS # 12',
].join('\n');

const HOUSE_LINES = [
  'West Virginia House of Delegates',
  '88TH LEGISLATURE - Regular Session',
  'SB 155\tRelating to synthetic education standards\tRCS# 42',
  '2/22/2027 5:08 PM',
  'PASSAGE',
  'Yeas: 1\tNays: 1\tAbsent: 1\tExc: 0\tPASSED',
  'YEAS: 1',
  'Aldridge',
  'NAYS: 1',
  'Halstead',
  'NOT VOTING: 1',
  'Hollis',
].join('\n');

describe('wv-votes native roll-call parser', () => {
  it('extracts PDF links from votes.cfm and parses both House and Senate Clerk PDF item lines', () => {
    const links = parseWvVoteLinks(
      `<table>
        <tr><td>SB 4</td><td>Title</td><td>02/20/2027</td><td><a href="/legisdocs/2027/RS/votes/senate/02-20-0012.pdf">Passed</a></td></tr>
        <tr><td>HB 1</td><td>Old</td><td>01/14/2027</td><td><a href="/legisdocs/2027/RS/votes/house/00001.pdf">Passed</a></td></tr>
      </table>`,
      wvVotesListingUrl(2027),
      '2027-02-01',
    );
    expect(links).toEqual([
      {
        url: 'https://www.wvlegislature.gov/legisdocs/2027/RS/votes/senate/02-20-0012.pdf',
        chamber: 'senate',
        date: '2027-02-20',
      },
    ]);

    const result = parseRollCalls(
      [
        {
          url: 'https://www.wvlegislature.gov/legisdocs/2027/RS/votes/senate/02-20-0012.pdf',
          body: SENATE_LINES,
        },
        {
          url: 'https://www.wvlegislature.gov/legisdocs/2027/RS/votes/house/00042.pdf',
          body: HOUSE_LINES,
        },
      ],
      makeContext('2027-02-01'),
    );
    expect(result.reports).toEqual([]);
    expect(result.rollCalls).toHaveLength(2);
    expect(result.rollCalls[0]).toMatchObject({
      bodyKey: 'wv-senate',
      voteDate: '2027-02-20',
      billIdentifier: 'SB 4',
      motionText: 'Recede and Pass',
    });
    expect(result.rollCalls[1]).toMatchObject({
      bodyKey: 'wv-house',
      voteDate: '2027-02-22',
      billIdentifier: 'SB 155',
      motionText: 'PASSAGE',
    });
    expect(result.rows.opencivicdata_personvote).toHaveLength(5);
  });

  it('holds back tally mismatches, skips unofficial hosts, and throws on bad PDF text', () => {
    const mismatch = HOUSE_LINES.replace('Yeas: 1', 'Yeas: 3');
    const held = parseRollCalls(
      [
        {
          url: 'https://www.wvlegislature.gov/legisdocs/2027/RS/votes/house/00042.pdf',
          body: mismatch,
        },
      ],
      makeContext(),
    );
    expect(held.reports).toHaveLength(1);
    expect(held.reports[0]?.reason).toBe('tally_mismatch');

    const skipped = parseRollCalls(
      [
        {
          url: 'https://unofficial.example.org/legisdocs/2027/RS/votes/house/00042.pdf',
          body: HOUSE_LINES,
        },
      ],
      makeContext(),
    );
    expect(skipped.counts['unofficial_host_skipped']).toBe(1);

    expect(() =>
      parseRollCalls(
        [
          {
            url: 'https://www.wvlegislature.gov/legisdocs/2027/RS/votes/house/bad.pdf',
            body: 'empty',
          },
        ],
        makeContext(),
      ),
    ).toThrow(OwnSiteFormatError);
  });
});
