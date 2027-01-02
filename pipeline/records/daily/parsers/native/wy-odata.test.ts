import { describe, expect, it } from 'vitest';
import { NameIndex, OwnSiteFormatError } from '../common.ts';
import type { NativeContext } from './common.ts';
import {
  parseRollCalls,
  parseWyBillList,
  parseWyVoterList,
  wyBillDetailUrl,
  wyOfficialBillUrl,
} from './wy-odata.ts';

const HOUSE_ORG = 'ocd-organization/00000000-0000-4000-8000-000000001601';
const SENATE_ORG = 'ocd-organization/00000000-0000-4000-8000-000000001602';
const REP_A = 'ocd-person/00000000-0000-4000-8000-000000001701';
const REP_B = 'ocd-person/00000000-0000-4000-8000-000000001702';
const REP_C = 'ocd-person/00000000-0000-4000-8000-000000001703';

function makeContext(from?: string): NativeContext {
  const names = new NameIndex({
    dumpLinks: [],
    aliases: [],
    memberships: new Map([
      [REP_A, [{ orgId: HOUSE_ORG, start: '2027-01-12', end: null }]],
      [REP_B, [{ orgId: HOUSE_ORG, start: '2027-01-12', end: null }]],
      [REP_C, [{ orgId: HOUSE_ORG, start: '2027-01-12', end: null }]],
    ]),
    roster: [
      {
        personId: REP_A,
        orgId: HOUSE_ORG,
        name: 'Grace Miller',
        givenName: 'Grace',
        familyName: 'Miller',
      },
      {
        personId: REP_B,
        orgId: HOUSE_ORG,
        name: 'Liam Miller',
        givenName: 'Liam',
        familyName: 'Miller',
      },
      {
        personId: REP_C,
        orgId: HOUSE_ORG,
        name: 'Morgan Ellis',
        givenName: 'Morgan',
        familyName: 'Ellis',
      },
    ],
  });
  return {
    chambers: { 'wy-house': HOUSE_ORG, 'wy-senate': SENATE_ORG },
    sessions: [{ id: 'sess-2027', identifier: '2027', start: '2027-01-12', end: '2027-03-08' }],
    bills: new Map([['sess-2027|HB 41', 'ocd-bill/00000000-0000-4000-8000-000000001801']]),
    names,
    ...(from === undefined ? {} : { from }),
  };
}

describe('wy-odata native roll-call parser', () => {
  it('merges disambiguating 1-2 letter initials onto surnames and filters active OData bills', () => {
    expect(parseWyVoterList('Miller, G, Miller, L, Ellis, Larson, JT')).toEqual([
      'Miller, G',
      'Miller, L',
      'Ellis',
      'Larson, JT',
    ]);
    const list = parseWyBillList(
      JSON.stringify({
        value: [
          { year: 2027, billNum: 'HB0041', lastActionDate: '2027-01-18T00:00:00Z' },
          { year: 2027, billNum: 'HB0010', lastActionDate: '2027-01-10T00:00:00Z' },
          { year: 2027, billNum: 'SF0002', lastActionDate: '2027-01-20T00:00:00Z' },
        ],
      }),
      '2027-01-15',
    );
    expect(list.map((b) => b.billNum)).toEqual(['SF0002', 'HB0041']);
  });

  it('parses floor and committee rollCalls and emits official wyoleg.gov bill source URLs', () => {
    const detailBody = JSON.stringify({
      id: 12905,
      year: 2027,
      bill: 'HB0041',
      rollCalls: [
        {
          year: 2027,
          voteID: 5080,
          chamber: 'H',
          voteDate: '2027-01-16T14:59:19',
          yesVotesCount: 2,
          yesVotes: 'Miller, G, Miller, L',
          noVotesCount: 0,
          noVotes: '',
          absentVotesCount: 0,
          absentVotes: '',
          conflictVotesCount: 0,
          conflictVotes: '',
          excusedVotesCount: 1,
          excusedVotes: 'Ellis',
          voteType: 'F',
          billNumber: 'HB0041',
          action: 'H 3rd Reading:Passed 2-0-1-0-0',
        },
        {
          year: 2027,
          voteID: -70,
          chamber: 'H',
          voteDate: '2027-01-15T15:05:07',
          yesVotesCount: 2,
          yesVotes: 'MILLER, G, ELLIS',
          noVotesCount: 1,
          noVotes: 'MILLER, L',
          absentVotesCount: 0,
          absentVotes: '',
          conflictVotesCount: 0,
          conflictVotes: '',
          excusedVotesCount: 0,
          excusedVotes: '',
          voteType: 'C',
          billNumber: 'HB0041',
          action: 'H03 - Revenue:Recommend Amend and Do Pass 2-1-0-0-0',
        },
      ],
    });

    const result = parseRollCalls(
      [{ url: wyBillDetailUrl(2027, 'HB0041'), body: detailBody }],
      makeContext('2027-01-12'),
    );
    expect(result.rollCalls).toHaveLength(2);
    expect(result.reports).toEqual([]);
    expect(result.rollCalls[0]).toMatchObject({
      bodyKey: 'wy-house',
      voteDate: '2027-01-16',
      billIdentifier: 'HB 41',
      venue: 'floor',
      sourceUrl: wyOfficialBillUrl(2027, 'HB0041'),
    });
    expect(result.rollCalls[1]).toMatchObject({
      bodyKey: 'wy-house',
      voteDate: '2027-01-15',
      venue: 'committee',
      committeeName: 'H03 - Revenue',
      sourceUrl: wyOfficialBillUrl(2027, 'HB0041'),
    });
    expect(new URL(result.rollCalls[0]?.sourceUrl ?? '').hostname).toBe('wyoleg.gov');
    expect(result.rows.opencivicdata_personvote).toHaveLength(6);
  });

  it('skips non-official hosts and throws OwnSiteFormatError on invalid JSON', () => {
    const skipped = parseRollCalls(
      [{ url: 'https://mirror.example.org/HB0041', body: '{}' }],
      makeContext(),
    );
    expect(skipped.counts['unofficial_host_skipped']).toBe(1);
    expect(() =>
      parseRollCalls([{ url: wyBillDetailUrl(2027, 'HB0041'), body: 'bad' }], makeContext()),
    ).toThrow(OwnSiteFormatError);
  });
});
