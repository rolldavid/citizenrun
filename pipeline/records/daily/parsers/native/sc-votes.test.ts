import { describe, expect, it } from 'vitest';
import { NameIndex, OwnSiteFormatError } from '../common.ts';
import type { NativeContext } from './common.ts';
import {
  parseRollCalls,
  parseScSessions,
  scChamberVotesUrl,
  scVoteHistoryUrl,
} from './sc-votes.ts';

const HOUSE_ORG = 'ocd-organization/00000000-0000-4000-8000-000000007101';
const SENATE_ORG = 'ocd-organization/00000000-0000-4000-8000-000000007102';
const REP_A = 'ocd-person/00000000-0000-4000-8000-000000007201';
const REP_B = 'ocd-person/00000000-0000-4000-8000-000000007202';
const REP_C = 'ocd-person/00000000-0000-4000-8000-000000007203';
const SEN_A = 'ocd-person/00000000-0000-4000-8000-000000007204';
const SEN_B = 'ocd-person/00000000-0000-4000-8000-000000007205';

function makeContext(from?: string): NativeContext {
  const names = new NameIndex({
    dumpLinks: [],
    aliases: [],
    memberships: new Map([
      [REP_A, [{ orgId: HOUSE_ORG, start: '2027-01-12', end: null }]],
      [REP_B, [{ orgId: HOUSE_ORG, start: '2027-01-12', end: null }]],
      [REP_C, [{ orgId: HOUSE_ORG, start: '2027-01-12', end: null }]],
      [SEN_A, [{ orgId: SENATE_ORG, start: '2027-01-12', end: null }]],
      [SEN_B, [{ orgId: SENATE_ORG, start: '2027-01-12', end: null }]],
    ]),
    roster: [
      { personId: REP_A, orgId: HOUSE_ORG, name: 'Terry Aldridge', familyName: 'Aldridge' },
      { personId: REP_B, orgId: HOUSE_ORG, name: 'Morgan Halstead', familyName: 'Halstead' },
      { personId: REP_C, orgId: HOUSE_ORG, name: 'Drew Mercer', familyName: 'Mercer' },
      { personId: SEN_A, orgId: SENATE_ORG, name: 'Jordan Prescott', familyName: 'Prescott' },
      { personId: SEN_B, orgId: SENATE_ORG, name: 'Casey Vance', familyName: 'Vance' },
    ],
  });
  return {
    chambers: { 'sc-house': HOUSE_ORG, 'sc-senate': SENATE_ORG },
    sessions: [
      { id: 'sess-2027-2028', identifier: '2027-2028', start: '2027-01-12', end: '2027-05-13' },
    ],
    bills: new Map([
      ['sess-2027-2028|H 3305', 'ocd-bill/00000000-0000-4000-8000-000000007301'],
      ['sess-2027-2028|S 126', 'ocd-bill/00000000-0000-4000-8000-000000007302'],
    ]),
    names,
    ...(from === undefined ? {} : { from }),
  };
}

describe('sc-votes native roll-call parser', () => {
  it('maps sessions and parses House and Senate REST vote JSON with stated STATS verification', () => {
    const sessions = parseScSessions(
      JSON.stringify({
        error: false,
        data: [
          { SESS_NUMBER: '127', SESS_START_DATE: '2027', SESS_END_DATE: '2028' },
          { SESS_NUMBER: '126', SESS_START_DATE: '2025', SESS_END_DATE: '2026' },
        ],
      }),
    );
    expect(sessions.get('2027-2028')).toBe(127);

    const housePayload = JSON.stringify({
      error: false,
      data: [
        {
          KEY: '31001',
          CHAMBER: 'H',
          VOTE_NUMBER: '12',
          SESS_NUMBER: '127',
          BILL_NUMBER: '3305',
          MOTION: 'Concur in Senate Amendments',
          VOTETIME: '2027-01-25 15:19:00',
          CHOICES: [
            {
              KEY: '41001',
              RESULT: '1',
              RESULTTEXT: 'Passed',
              YEAS: '1',
              NAYS: '1',
              STATS: { Yeas: 1, Nays: 1, 'N/V': 0, 'Exc. Abs.': 1, 'Pres.': 0, Abstain: 0 },
              SPONSORS: [
                { HOWVOTED: 'Y', FULL_NAME: 'Aldridge, Terry' },
                { HOWVOTED: 'N', FULL_NAME: 'Halstead, Morgan' },
                { HOWVOTED: 'EA', FULL_NAME: 'Mercer, Drew' },
              ],
            },
          ],
        },
      ],
    });

    const senatePayload = JSON.stringify({
      error: false,
      data: [
        {
          KEY: '31050',
          CHAMBER: 'S',
          VOTE_NUMBER: '7',
          SESS_NUMBER: '127',
          BILL_NUMBER: '126',
          MOTION: 'Passage of Bill',
          VOTETIME: '2027-01-26 14:00:00',
          CHOICES: [
            {
              KEY: '41050',
              RESULT: '1',
              RESULTTEXT: 'Passed',
              YEAS: '2',
              NAYS: '0',
              STATS: { Yeas: 2, Nays: 0, 'N/V': 0, 'Exc. Abs.': 0, 'Pres.': 0, Abstain: 0 },
              SPONSORS: [
                { HOWVOTED: 'Y', FULL_NAME: 'Prescott, Jordan' },
                { HOWVOTED: 'Y', FULL_NAME: 'Vance, Casey' },
              ],
            },
          ],
        },
      ],
    });

    const result = parseRollCalls(
      [
        { url: scChamberVotesUrl(127, 'house'), body: housePayload },
        { url: scChamberVotesUrl(127, 'senate'), body: senatePayload },
      ],
      makeContext('2027-01-20'),
    );
    expect(result.reports).toEqual([]);
    expect(result.rollCalls).toHaveLength(2);
    expect(result.rollCalls[0]).toMatchObject({
      bodyKey: 'sc-house',
      voteDate: '2027-01-25',
      billIdentifier: 'H 3305',
    });
    expect(result.rollCalls[1]).toMatchObject({
      bodyKey: 'sc-senate',
      voteDate: '2027-01-26',
      billIdentifier: 'S 126',
    });
    expect(result.rows.opencivicdata_votesource[0]?.['url']).toBe(scVoteHistoryUrl('31001'));
  });

  it('holds back tally mismatches, skips unofficial hosts, and throws on malformed JSON', () => {
    const mismatchPayload = JSON.stringify({
      error: false,
      data: [
        {
          KEY: '31099',
          CHAMBER: 'H',
          SESS_NUMBER: '127',
          BILL_NUMBER: '3305',
          MOTION: 'Passage',
          VOTETIME: '2027-01-25 15:19:00',
          CHOICES: [
            {
              KEY: '41099',
              RESULT: '1',
              STATS: { Yeas: 5, Nays: 0 },
              SPONSORS: [{ HOWVOTED: 'Y', FULL_NAME: 'Aldridge, Terry' }],
            },
          ],
        },
      ],
    });
    const held = parseRollCalls(
      [{ url: scChamberVotesUrl(127, 'house'), body: mismatchPayload }],
      makeContext(),
    );
    expect(held.reports).toHaveLength(1);
    expect(held.reports[0]?.reason).toBe('tally_mismatch');

    const skipped = parseRollCalls(
      [{ url: 'https://unofficial.example.org/vote/127/house', body: '{}' }],
      makeContext(),
    );
    expect(skipped.counts['unofficial_host_skipped']).toBe(1);

    expect(() =>
      parseRollCalls([{ url: scChamberVotesUrl(127, 'house'), body: 'bad' }], makeContext()),
    ).toThrow(OwnSiteFormatError);
  });
});
