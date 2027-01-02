import { describe, expect, it } from 'vitest';
import { NameIndex, OwnSiteFormatError } from '../common.ts';
import type { NativeContext } from './common.ts';
import {
  nmSessionFolder,
  nmVotesDirectoryUrl,
  parseNmVotesDirectory,
  parseRollCalls,
} from './nm-votes.ts';

const HOUSE_ORG = 'ocd-organization/00000000-0000-4000-8000-000000009101';
const SENATE_ORG = 'ocd-organization/00000000-0000-4000-8000-000000009102';
const REP_A = 'ocd-person/00000000-0000-4000-8000-000000009201';
const REP_B = 'ocd-person/00000000-0000-4000-8000-000000009202';
const REP_C = 'ocd-person/00000000-0000-4000-8000-000000009203';
const REP_D = 'ocd-person/00000000-0000-4000-8000-000000009204';
const SEN_A = 'ocd-person/00000000-0000-4000-8000-000000009205';
const SEN_B = 'ocd-person/00000000-0000-4000-8000-000000009206';
const SEN_C = 'ocd-person/00000000-0000-4000-8000-000000009207';

function makeContext(from?: string): NativeContext {
  const names = new NameIndex({
    dumpLinks: [],
    aliases: [],
    memberships: new Map([
      [REP_A, [{ orgId: HOUSE_ORG, start: '2027-01-19', end: null }]],
      [REP_B, [{ orgId: HOUSE_ORG, start: '2027-01-19', end: null }]],
      [REP_C, [{ orgId: HOUSE_ORG, start: '2027-01-19', end: null }]],
      [REP_D, [{ orgId: HOUSE_ORG, start: '2027-01-19', end: null }]],
      [SEN_A, [{ orgId: SENATE_ORG, start: '2027-01-19', end: null }]],
      [SEN_B, [{ orgId: SENATE_ORG, start: '2027-01-19', end: null }]],
      [SEN_C, [{ orgId: SENATE_ORG, start: '2027-01-19', end: null }]],
    ]),
    roster: [
      { personId: REP_A, orgId: HOUSE_ORG, name: 'Alex Aldridge', familyName: 'Aldridge' },
      { personId: REP_B, orgId: HOUSE_ORG, name: 'Morgan Halstead', familyName: 'Halstead' },
      { personId: REP_C, orgId: HOUSE_ORG, name: 'Taylor Hollis', familyName: 'Hollis' },
      { personId: REP_D, orgId: HOUSE_ORG, name: 'Drew Mercer', familyName: 'Mercer' },
      { personId: SEN_A, orgId: SENATE_ORG, name: 'Jordan Prescott', familyName: 'Prescott' },
      { personId: SEN_B, orgId: SENATE_ORG, name: 'Casey Vance', familyName: 'Vance' },
      { personId: SEN_C, orgId: SENATE_ORG, name: 'Robin Sterling', familyName: 'Sterling' },
    ],
  });
  return {
    chambers: { 'nm-house': HOUSE_ORG, 'nm-senate': SENATE_ORG },
    sessions: [{ id: 'sess-2027', identifier: '2027', start: '2027-01-19', end: '2027-03-20' }],
    bills: new Map([['sess-2027|HB 1', 'ocd-bill/00000000-0000-4000-8000-000000009301']]),
    names,
    ...(from === undefined ? {} : { from }),
  };
}

const HOUSE_POS_LINES = [
  '100@OFFICIAL ROLL CALL',
  '100@NEW MEXICO HOUSE OF REPRESENTATIVES',
  '35@LEGISLATIVE DAY 3\t300@DATE:01/22/2027 1:28:53 PM',
  '35@RCS# 5',
  '35@HB 1/ec',
  '35@F I N A L P A S S A G E with emergency clause',
  '35@YEAS: 2\t120@NAYS: 1\t200@PNV: 0\t280@EXCUSED: 0\t360@ABSENT: 1',
  '36@REPRESENTATIVE\t146@YEA NAY PNV\t225@EXC\t256@ABSENT\t307@REPRESENTATIVE\t416@YEA NAY PNV\t496@EXC\t527@ABSENT',
  '35@Aldridge\t153@X\t306@Hollis\t449@X',
  '35@Halstead\t153@X\t306@Mercer\t544@X',
].join('\n');

const SENATE_POS_LINES = [
  '100@OFFICIAL ROLL CALL',
  '100@NEW MEXICO STATE SENATE',
  '35@LEGISLATIVE DAY 4\t300@DATE:\t340@01/23/27',
  '35@RCS#\t80@17',
  '35@HOUSE BILL 1, WITH EMERGENCY CLAUSE',
  '149@YES\t184@NO\t212@ABS\t245@EXC\t277@REC\t419@YES\t455@NO\t483@ABS\t516@EXC\t548@REC',
  '37@PRESCOTT\t157@X\t307@VANCE\t463@X',
  '37@STERLING\t253@X',
  '37@TOTAL =>\t157@1\t192@1\t220@0\t253@1\t285@0',
  '37@PASSED: 1-1',
].join('\n');

describe('nm-votes native roll-call parser', () => {
  it('maps session folders, filters directory listings, and parses positioned House and Senate PDFs', () => {
    expect(nmSessionFolder('2027')).toBe('27 Regular');
    expect(nmSessionFolder('2025S1')).toBe('25 Special');

    const dirUrl = nmVotesDirectoryUrl('27 Regular');
    const links = parseNmVotesDirectory(
      `<pre><A HREF="/Sessions/27%20Regular/">[To Parent Directory]</A><br><br>` +
        ` 1/20/2027 12:00 PM 37512 <A HREF="/Sessions/27%20Regular/votes/010.084.PDF">010.084.PDF</A><br>` +
        ` 1/22/2027 1:28 PM 72865 <A HREF="/Sessions/27%20Regular/votes/HB0001HVOTE.PDF">HB0001HVOTE.PDF</A><br>` +
        ` 1/23/2027 2:48 PM 36263 <A HREF="/Sessions/27%20Regular/votes/HB0001SVOTE.PDF">HB0001SVOTE.PDF</A><br></pre>`,
      dirUrl,
      '2027-01-21',
    );
    expect(links.map((l) => l.fileName)).toEqual(['HB0001HVOTE.PDF', 'HB0001SVOTE.PDF']);

    const result = parseRollCalls(
      [
        { url: `${dirUrl}HB0001HVOTE.PDF`, body: HOUSE_POS_LINES },
        { url: `${dirUrl}HB0001SVOTE.PDF`, body: SENATE_POS_LINES },
      ],
      makeContext('2027-01-21'),
    );
    expect(result.reports).toEqual([]);
    expect(result.rollCalls).toHaveLength(2);
    expect(result.rollCalls[0]).toMatchObject({
      bodyKey: 'nm-house',
      voteDate: '2027-01-22',
      billIdentifier: 'HB 1',
      motionText: 'FINALPASSAGE with emergency clause',
    });
    expect(result.rollCalls[1]).toMatchObject({
      bodyKey: 'nm-senate',
      voteDate: '2027-01-23',
      billIdentifier: 'HB 1',
    });
    expect(result.rows.opencivicdata_personvote).toHaveLength(7);
  });

  it('holds back tally mismatches, skips unofficial hosts, and throws on bad PDF text', () => {
    const dirUrl = nmVotesDirectoryUrl('27 Regular');
    const mismatch = HOUSE_POS_LINES.replace('YEAS: 2', 'YEAS: 5');
    const held = parseRollCalls(
      [{ url: `${dirUrl}HB0001HVOTE.PDF`, body: mismatch }],
      makeContext(),
    );
    expect(held.reports).toHaveLength(1);
    expect(held.reports[0]?.reason).toBe('tally_mismatch');

    const skipped = parseRollCalls(
      [
        {
          url: 'https://unofficial.example.org/Sessions/27%20Regular/votes/HB0001HVOTE.PDF',
          body: HOUSE_POS_LINES,
        },
      ],
      makeContext(),
    );
    expect(skipped.counts['unofficial_host_skipped']).toBe(1);

    expect(() =>
      parseRollCalls([{ url: `${dirUrl}HB0001HVOTE.PDF`, body: '35@unrecognized' }], makeContext()),
    ).toThrow(OwnSiteFormatError);
  });
});
