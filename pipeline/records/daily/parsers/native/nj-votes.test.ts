import { describe, expect, it } from 'vitest';
import { NameIndex, OwnSiteFormatError } from '../common.ts';
import type { NativeContext } from './common.ts';
import { njVotesZipUrl, parseRollCalls } from './nj-votes.ts';

const HOUSE_ORG = 'ocd-organization/00000000-0000-4000-8000-000000000701';
const SENATE_ORG = 'ocd-organization/00000000-0000-4000-8000-000000000702';
const SEN_A = 'ocd-person/00000000-0000-4000-8000-000000000801';
const SEN_B = 'ocd-person/00000000-0000-4000-8000-000000000802';
const ASM_A = 'ocd-person/00000000-0000-4000-8000-000000000803';

function makeContext(from?: string): NativeContext {
  const names = new NameIndex({
    dumpLinks: [],
    aliases: [],
    memberships: new Map([
      [SEN_A, [{ orgId: SENATE_ORG, start: '2026-01-13', end: null }]],
      [SEN_B, [{ orgId: SENATE_ORG, start: '2026-01-13', end: null }]],
      [ASM_A, [{ orgId: HOUSE_ORG, start: '2026-01-13', end: null }]],
    ]),
    roster: [
      { personId: SEN_A, orgId: SENATE_ORG, name: 'Carmen Navarro', familyName: 'Navarro' },
      { personId: SEN_B, orgId: SENATE_ORG, name: 'James Whitaker', familyName: 'Whitaker' },
      { personId: ASM_A, orgId: HOUSE_ORG, name: 'Taylor Sutton', familyName: 'Sutton' },
    ],
  });
  return {
    chambers: { 'nj-house': HOUSE_ORG, 'nj-senate': SENATE_ORG },
    sessions: [{ id: 'sess-222', identifier: '222', start: '2026-01-13', end: '2027-12-31' }],
    bills: new Map([['sess-222|A 794', 'ocd-bill/00000000-0000-4000-8000-000000000901']]),
    names,
    ...(from === undefined ? {} : { from }),
  };
}

describe('nj-votes native roll-call parser', () => {
  it('parses Assembly and Senate CSV rows grouped by bill, date, and action', () => {
    const senateCsv = [
      '"Bill","Full_Name","Session_Date","CurrentStatus","Abstract","Action","Legislator_Vote"',
      '"A794   ","Navarro, Carmen F.","01/14/2027","APP","Synthetic municipal property bill","3RDG FINAL PASSAGE","Y"',
      '"A794   ","Whitaker, James","01/14/2027","APP","Synthetic municipal property bill","3RDG FINAL PASSAGE","N"',
      '"A794   ","Whitaker, James","01/02/2027","APP","Older vote before from","3RDG FINAL PASSAGE","Y"',
    ].join('\r\n');
    const assemblyCsv = [
      '"Bill","Full_Name","Session_Date","CurrentStatus","Abstract","Action","Legislator_Vote"',
      '"S120   ","Sutton, Taylor","01/15/2027","PASS","Synthetic transit act","3RDG FINAL PASSAGE",',
    ].join('\n');

    const result = parseRollCalls(
      [
        { url: njVotesZipUrl('S', 2027), body: senateCsv },
        { url: njVotesZipUrl('A', 2027), body: assemblyCsv },
      ],
      makeContext('2027-01-10'),
    );

    expect(result.rollCalls).toHaveLength(2);
    expect(result.rollCalls[0]).toMatchObject({
      bodyKey: 'nj-senate',
      voteDate: '2027-01-14',
      billIdentifier: 'A 794',
      motionText: '3RDG FINAL PASSAGE',
      sourceUrl: njVotesZipUrl('S', 2027),
    });
    expect(result.rollCalls[1]).toMatchObject({
      bodyKey: 'nj-house',
      voteDate: '2027-01-15',
      billIdentifier: 'S 120',
      sourceUrl: njVotesZipUrl('A', 2027),
    });
    expect(result.counts['before_from']).toBe(1);
    expect(result.rows.opencivicdata_personvote).toHaveLength(3);
    expect(result.rows.opencivicdata_personvote[2]).toMatchObject({
      voter_id: ASM_A,
      option: 'not voting',
    });
  });

  it('rejects unofficial hosts and CSVs missing required columns', () => {
    const skipped = parseRollCalls(
      [{ url: 'https://mirror.example.org/votes/S2027.zip', body: '' }],
      makeContext(),
    );
    expect(skipped.counts['unofficial_host_skipped']).toBe(1);
    expect(() =>
      parseRollCalls(
        [{ url: njVotesZipUrl('S', 2027), body: '"ColA","ColB"\n"1","2"' }],
        makeContext(),
      ),
    ).toThrow(OwnSiteFormatError);
  });
});
