import { describe, expect, it } from 'vitest';
import { NameIndex, OwnSiteFormatError } from '../common.ts';
import type { NativeContext } from './common.ts';
import {
  parseRollCalls,
  parseSdActionLogVotes,
  parseSdBills,
  parseSdSessions,
  sdActionLogUrl,
  sdVoteUrl,
} from './sd-api.ts';

const HOUSE_ORG = 'ocd-organization/00000000-0000-4000-8000-000000001301';
const SENATE_ORG = 'ocd-organization/00000000-0000-4000-8000-000000001302';
const REP_A = 'ocd-person/00000000-0000-4000-8000-000000001401';
const REP_B = 'ocd-person/00000000-0000-4000-8000-000000001402';

function makeContext(from?: string): NativeContext {
  const names = new NameIndex({
    dumpLinks: [],
    aliases: [],
    memberships: new Map([
      [REP_A, [{ orgId: HOUSE_ORG, start: '2027-01-12', end: null }]],
      [REP_B, [{ orgId: HOUSE_ORG, start: '2027-01-12', end: null }]],
    ]),
    roster: [
      {
        personId: REP_A,
        orgId: HOUSE_ORG,
        name: 'Riley Vance',
        givenName: 'Riley',
        familyName: 'Vance',
      },
      {
        personId: REP_B,
        orgId: HOUSE_ORG,
        name: 'Jordan Hale',
        givenName: 'Jordan',
        familyName: 'Hale',
      },
    ],
  });
  return {
    chambers: { 'sd-house': HOUSE_ORG, 'sd-senate': SENATE_ORG },
    sessions: [{ id: 'sess-2027', identifier: '2027', start: '2027-01-12', end: '2027-03-31' }],
    bills: new Map([['sess-2027|HB 1001', 'ocd-bill/00000000-0000-4000-8000-000000001501']]),
    names,
    ...(from === undefined ? {} : { from }),
  };
}

describe('sd-api native roll-call parser', () => {
  it('parses sessions, bills, action logs, and floor/committee vote records', () => {
    const sessMap = parseSdSessions(
      JSON.stringify([
        { SessionId: 174, Year: '2027', SpecialSession: false },
        { SessionId: 71, Year: '2026', SpecialSession: false },
      ]),
    );
    expect(sessMap.get('2027')).toBe(174);
    expect(
      parseSdBills(JSON.stringify([{ BillId: 27476, BillType: 'HB', BillNumber: '1001' }])),
    ).toEqual([{ billId: 27476, identifier: 'HB 1001' }]);

    const actionLogBody = JSON.stringify([
      {
        ActionId: 21,
        StatusText: 'Do Pass Amended',
        ActionDate: '2027-01-20T07:45:00-06:00',
        Result: 'P',
        ActionCommittee: {
          Name: 'Agriculture and Natural Resources',
          FullName: 'House Agriculture and Natural Resources',
          Body: 'H',
          FullBody: false,
        },
        Vote: { VoteId: 90001, Yeas: 1, Nays: 1, Excused: 0, Absent: 0, Present: 0 },
      },
      {
        ActionId: 22,
        StatusText: 'Do Pass',
        ActionDate: '2027-01-22T14:00:00-06:00',
        Result: 'P',
        ActionCommittee: {
          Name: 'House of Representatives',
          FullName: 'House of Representatives',
          Body: 'H',
          FullBody: true,
        },
        Vote: { VoteId: 90002, Yeas: 2, Nays: 0, Excused: 0, Absent: 0, Present: 0 },
      },
    ]);
    expect(parseSdActionLogVotes(actionLogBody, '2027-01-21')).toHaveLength(1);

    const voteCommitteeBody = JSON.stringify({
      VoteId: 90001,
      SessionId: 174,
      Bill: [{ BillId: 27476, BillType: 'HB', BillNumber: 1001 }],
      RollCalls: [
        { FirstName: 'Riley', LastName: 'Vance', FormattedUniqueName: 'Vance', Vote1: 'Yea' },
        { FirstName: 'Jordan', LastName: 'Hale', FormattedUniqueName: 'Hale', Vote1: 'Nay' },
      ],
    });
    const voteFloorBody = JSON.stringify({
      VoteId: 90002,
      SessionId: 174,
      Bill: [{ BillId: 27476, BillType: 'HB', BillNumber: 1001 }],
      RollCalls: [
        { FirstName: 'Riley', LastName: 'Vance', FormattedUniqueName: 'Vance', Vote1: 'Yea' },
        { FirstName: 'Jordan', LastName: 'Hale', FormattedUniqueName: 'Hale', Vote1: 'Yea' },
      ],
    });

    const result = parseRollCalls(
      [
        { url: sdActionLogUrl(27476), body: actionLogBody },
        { url: sdVoteUrl(90001), body: voteCommitteeBody },
        { url: sdVoteUrl(90002), body: voteFloorBody },
      ],
      makeContext('2027-01-12'),
    );
    expect(result.rollCalls).toHaveLength(2);
    expect(result.reports).toEqual([]);
    expect(result.rollCalls[0]).toMatchObject({
      bodyKey: 'sd-house',
      voteDate: '2027-01-20',
      billIdentifier: 'HB 1001',
      venue: 'committee',
      committeeName: 'House Agriculture and Natural Resources',
      sourceUrl: sdVoteUrl(90001),
    });
    expect(result.rollCalls[1]).toMatchObject({
      bodyKey: 'sd-house',
      voteDate: '2027-01-22',
      venue: 'floor',
      sourceUrl: sdVoteUrl(90002),
    });
    expect(result.rows.opencivicdata_personvote).toHaveLength(4);
  });

  it('rejects non-official hosts and invalid vote JSON', () => {
    const skipped = parseRollCalls(
      [{ url: 'https://mirror.example.org/api/Votes/1', body: '{}' }],
      makeContext(),
    );
    expect(skipped.counts['unofficial_host_skipped']).toBe(1);
    expect(() => parseRollCalls([{ url: sdVoteUrl(1), body: 'not-json' }], makeContext())).toThrow(
      OwnSiteFormatError,
    );
  });
});
