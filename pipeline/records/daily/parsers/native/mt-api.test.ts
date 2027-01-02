import { describe, expect, it } from 'vitest';
import { NameIndex, OwnSiteFormatError } from '../common.ts';
import type { NativeContext } from './common.ts';
import {
  MT_CRAWL_DELAY_MS,
  mtBillVotesUrl,
  mtLegislatorsUrl,
  parseMtBillSearchPage,
  parseMtSessions,
  parseRollCalls,
} from './mt-api.ts';

const HOUSE_ORG = 'ocd-organization/00000000-0000-4000-8000-000000002101';
const SENATE_ORG = 'ocd-organization/00000000-0000-4000-8000-000000002102';
const REP_A = 'ocd-person/00000000-0000-4000-8000-000000002201';
const REP_B = 'ocd-person/00000000-0000-4000-8000-000000002202';
const REP_C = 'ocd-person/00000000-0000-4000-8000-000000002203';
const SEN_A = 'ocd-person/00000000-0000-4000-8000-000000002204';

function makeContext(from?: string): NativeContext {
  const names = new NameIndex({
    dumpLinks: [],
    aliases: [],
    memberships: new Map([
      [REP_A, [{ orgId: HOUSE_ORG, start: '2027-01-04', end: null }]],
      [REP_B, [{ orgId: HOUSE_ORG, start: '2027-01-04', end: null }]],
      [REP_C, [{ orgId: HOUSE_ORG, start: '2027-01-04', end: null }]],
      [SEN_A, [{ orgId: SENATE_ORG, start: '2027-01-04', end: null }]],
    ]),
    roster: [
      {
        personId: REP_A,
        orgId: HOUSE_ORG,
        name: 'Morgan Halstead',
        givenName: 'Morgan',
        familyName: 'Halstead',
        district: '12',
        party: 'R',
      },
      {
        personId: REP_B,
        orgId: HOUSE_ORG,
        name: 'Taylor Mercer',
        givenName: 'Taylor',
        familyName: 'Mercer',
        district: '44',
        party: 'D',
      },
      {
        personId: REP_C,
        orgId: HOUSE_ORG,
        name: 'Casey Prescott',
        givenName: 'Casey',
        familyName: 'Prescott',
        district: '71',
        party: 'R',
      },
      {
        personId: SEN_A,
        orgId: SENATE_ORG,
        name: 'Jordan Vance',
        givenName: 'Jordan',
        familyName: 'Vance',
        district: '19',
        party: 'R',
      },
    ],
  });
  return {
    chambers: { 'mt-house': HOUSE_ORG, 'mt-senate': SENATE_ORG },
    sessions: [{ id: 'sess-2027', identifier: '2027', start: '2027-01-04', end: '2027-04-30' }],
    bills: new Map([['sess-2027|HB 135', 'ocd-bill/00000000-0000-4000-8000-000000002301']]),
    names,
    ...(from === undefined ? {} : { from }),
  };
}

describe('mt-api native roll-call parser', () => {
  it('maps sessions, filters bill search candidates by vote date, and parses House and Senate roll calls', () => {
    expect(MT_CRAWL_DELAY_MS).toBe(10_000);
    const sessions = parseMtSessions(
      JSON.stringify([
        { id: 2, ordinals: '20251', startDate: '2025-01-06T00:00:00', type: 'REGULAR' },
        { id: 3, ordinals: '20271', startDate: '2027-01-04T07:00:00', type: 'REGULAR' },
      ]),
    );
    expect(sessions.get('2027')).toBe(3);
    expect(sessions.get('20271')).toBe(3);

    const search = parseMtBillSearchPage(
      JSON.stringify({
        content: [
          {
            id: 501,
            billNumber: 135,
            billType: { code: 'HB' },
            draft: {
              billStatuses: [
                { timeStamp: '2027-01-12T10:00:00', vote: null },
                {
                  timeStamp: '2027-01-24T14:17:00',
                  vote: { id: 880, dateTime: '2027-01-24T14:17:31' },
                },
              ],
            },
          },
          {
            id: 502,
            billNumber: 136,
            billType: { code: 'HB' },
            draft: {
              billStatuses: [
                {
                  timeStamp: '2027-01-05T09:00:00',
                  vote: { id: 800, dateTime: '2027-01-05T09:00:00' },
                },
              ],
            },
          },
        ],
        last: true,
      }),
      '2027-01-20',
    );
    expect(search.isLast).toBe(true);
    expect(search.candidates).toEqual([
      { billId: 501, identifier: 'HB 135', latestVoteDate: '2027-01-24' },
    ]);

    const legDoc = {
      url: mtLegislatorsUrl(3),
      body: JSON.stringify([
        {
          id: 10,
          firstName: 'Morgan',
          lastName: 'Halstead',
          chamber: 'HOUSE',
          politicalParty: { code: 'R', name: 'Republican' },
          district: { number: 12 },
        },
        {
          id: 11,
          firstName: 'Taylor',
          lastName: 'Mercer',
          chamber: 'HOUSE',
          politicalParty: { code: 'D', name: 'Democrat' },
          district: { number: 44 },
        },
        {
          id: 12,
          firstName: 'Casey',
          lastName: 'Prescott',
          chamber: 'HOUSE',
          politicalParty: { code: 'R', name: 'Republican' },
          district: { number: 71 },
        },
        {
          id: 20,
          firstName: 'Jordan',
          lastName: 'Vance',
          chamber: 'SENATE',
          politicalParty: { code: 'R', name: 'Republican' },
          district: { number: 19 },
        },
      ]),
    };

    const votesDoc = {
      url: mtBillVotesUrl(501),
      body: JSON.stringify([
        {
          id: 880,
          sessionId: 3,
          dateTime: '2027-01-24T14:17:31',
          motion: 'Do Pass',
          systemId: { chamber: 'HOUSE', sequence: 202 },
          bill: { id: 501, billNumber: 135, billType: { code: 'HB' } },
          billStatus: {
            result: 'BILL_PASSED',
            standingCommitteeId: null,
            billStatusCode: { chamber: 'HOUSE', name: '(H) 2nd Reading' },
          },
          legislatorVotes: [
            { legislatorId: 10, voteType: 'YES' },
            { legislatorId: 11, voteType: 'NO' },
            { legislatorId: 12, voteType: 'YES_EXCUSED' },
          ],
        },
        {
          id: 890,
          sessionId: 3,
          dateTime: '2027-02-02T11:00:00',
          motion: 'Do Concur',
          systemId: { chamber: 'SENATE', sequence: 405 },
          bill: { id: 501, billNumber: 135, billType: { code: 'HB' } },
          billStatus: {
            result: 'BILL_CONCURRED',
            standingCommitteeId: null,
            billStatusCode: { chamber: 'SENATE', name: '(S) 3rd Reading' },
          },
          legislatorVotes: [{ legislatorId: 20, voteType: 'YES' }],
        },
      ]),
    };

    const result = parseRollCalls([legDoc, votesDoc], makeContext('2027-01-20'));
    expect(result.reports).toEqual([]);
    expect(result.rollCalls).toHaveLength(2);
    expect(result.rollCalls[0]).toMatchObject({
      bodyKey: 'mt-house',
      voteDate: '2027-01-24',
      billIdentifier: 'HB 135',
      motionText: '(H) 2nd Reading - Do Pass',
    });
    expect(result.rows.opencivicdata_personvote).toHaveLength(4);
    expect(result.rows.opencivicdata_votesource[0]?.['url']).toBe(mtBillVotesUrl(501));
  });

  it('rejects unofficial hosts and throws OwnSiteFormatError on malformed JSON', () => {
    const skipped = parseRollCalls(
      [{ url: 'https://unofficial.example.org/bills/v1/votes/findByBillId?billId=1', body: '[]' }],
      makeContext(),
    );
    expect(skipped.rollCalls).toHaveLength(0);
    expect(skipped.counts['unofficial_host_skipped']).toBe(1);

    expect(() => parseRollCalls([{ url: mtBillVotesUrl(1), body: '{bad' }], makeContext())).toThrow(
      OwnSiteFormatError,
    );
  });
});
