import { describe, expect, it } from 'vitest';
import { NameIndex, OwnSiteFormatError } from '../common.ts';
import type { NativeContext } from './common.ts';
import { orMeasureVotesUrl, parseOrOdataPage, parseRollCalls } from './or-odata.ts';

const HOUSE_ORG = 'ocd-organization/00000000-0000-4000-8000-000000000401';
const SENATE_ORG = 'ocd-organization/00000000-0000-4000-8000-000000000402';
const SEN_A = 'ocd-person/00000000-0000-4000-8000-000000000501';
const SEN_B = 'ocd-person/00000000-0000-4000-8000-000000000502';
const REP_A = 'ocd-person/00000000-0000-4000-8000-000000000503';

function makeContext(from?: string): NativeContext {
  const names = new NameIndex({
    dumpLinks: [],
    aliases: [],
    memberships: new Map([
      [SEN_A, [{ orgId: SENATE_ORG, start: '2027-01-11', end: null }]],
      [SEN_B, [{ orgId: SENATE_ORG, start: '2027-01-11', end: null }]],
      [REP_A, [{ orgId: HOUSE_ORG, start: '2027-01-11', end: null }]],
    ]),
    roster: [
      { personId: SEN_A, orgId: SENATE_ORG, name: 'Morgan Ellis', familyName: 'Ellis' },
      { personId: SEN_B, orgId: SENATE_ORG, name: 'Devon Mercer', familyName: 'Mercer' },
      { personId: REP_A, orgId: HOUSE_ORG, name: 'Quinn Harper', familyName: 'Harper' },
    ],
  });
  return {
    chambers: { 'or-house': HOUSE_ORG, 'or-senate': SENATE_ORG },
    sessions: [{ id: 'sess-2027R1', identifier: '2027R1', start: '2027-01-11', end: '2027-06-27' }],
    bills: new Map([['sess-2027R1|SCR 207', 'ocd-bill/00000000-0000-4000-8000-000000000601']]),
    names,
    ...(from === undefined ? {} : { from }),
  };
}

describe('or-odata native roll-call parser', () => {
  it('groups MeasureVotes rows by MeasureHistoryId and links House and Senate votes', () => {
    const url = orMeasureVotesUrl('2027R1', '2027-01-11');
    const body = JSON.stringify({
      'odata.metadata':
        'https://api.oregonlegislature.gov/odata/ODataService.svc/$metadata#MeasureVotes',
      value: [
        {
          MeasureVoteId: 1001,
          MeasureHistoryId: 7001,
          SessionKey: '2027R1',
          MeasurePrefix: 'SCR',
          MeasureNumber: 207,
          Vote: 'Aye',
          Chamber: 'S',
          ActionDate: '2027-01-14T09:28:55',
          ActionText: 'Rules suspended. Final reading. Adopted.',
          VoteName: 'Sen Ellis',
        },
        {
          MeasureVoteId: 1002,
          MeasureHistoryId: 7001,
          SessionKey: '2027R1',
          MeasurePrefix: 'SCR',
          MeasureNumber: 207,
          Vote: 'Nay',
          Chamber: 'S',
          ActionDate: '2027-01-14T09:28:55',
          ActionText: 'Rules suspended. Final reading. Adopted.',
          VoteName: 'Sen Mercer',
        },
        {
          MeasureVoteId: 1003,
          MeasureHistoryId: 7002,
          SessionKey: '2027R1',
          MeasurePrefix: 'HB',
          MeasureNumber: 2001,
          Vote: 'Excused',
          Chamber: 'H',
          ActionDate: '2027-01-15T11:05:00',
          ActionText: 'Third reading. Motion failed.',
          VoteName: 'Rep Harper',
        },
      ],
    });

    expect(parseOrOdataPage(body).rows).toHaveLength(3);
    const result = parseRollCalls([{ url, body }], makeContext('2027-01-12'));
    expect(result.rollCalls).toHaveLength(2);
    expect(result.rollCalls[0]).toMatchObject({
      bodyKey: 'or-senate',
      voteDate: '2027-01-14',
      billIdentifier: 'SCR 207',
      sourceUrl: url,
    });
    expect(result.rows.opencivicdata_voteevent[0]).toMatchObject({
      result: 'pass',
      motion_classification: '{passage}',
    });
    expect(result.rows.opencivicdata_voteevent[1]).toMatchObject({ result: 'fail' });
    expect(result.rows.opencivicdata_personvote).toHaveLength(3);
  });

  it('rejects non-official hosts and malformed OData payloads', () => {
    const skipped = parseRollCalls(
      [{ url: 'https://mirror.example.org/MeasureVotes', body: '{"value":[]}' }],
      makeContext(),
    );
    expect(skipped.counts['unofficial_host_skipped']).toBe(1);
    expect(() =>
      parseRollCalls([{ url: orMeasureVotesUrl('2027R1'), body: '{"notValue":1}' }], makeContext()),
    ).toThrow(OwnSiteFormatError);
  });
});
