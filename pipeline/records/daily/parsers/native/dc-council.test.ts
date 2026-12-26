import { describe, expect, it } from 'vitest';
import { NameIndex, billKey } from '../common.ts';
import type { NativeContext } from './common.ts';
import { DC_COUNCIL_SEARCH_URL, dcVoteSearchPayload, parseRollCalls } from './dc-council.ts';

function sampleContext(): NativeContext {
  const orgId = 'ocd-organization/dc-council';
  const memberships = new Map([
    ['ocd-person/p1', [{ orgId, start: '2025-01-02', end: null }]],
    ['ocd-person/p2', [{ orgId, start: '2025-01-02', end: null }]],
    ['ocd-person/p3', [{ orgId, start: '2025-01-02', end: null }]],
  ]);
  const names = new NameIndex({
    dumpLinks: [],
    aliases: [],
    memberships,
    roster: [
      { personId: 'ocd-person/p1', name: 'Phil Mendelson' },
      { personId: 'ocd-person/p2', name: 'Brianne Nadeau' },
      { personId: 'ocd-person/p3', name: 'Charles Allen' },
    ],
  });
  return {
    chambers: { 'dc-legislature': orgId },
    sessions: [{ id: 'sess-26', identifier: '26', start: '2025-01-02', end: '2026-12-31' }],
    bills: new Map([[billKey('sess-26', 'B26-0142'), 'ocd-bill/b26-142']]),
    names,
  };
}

describe('DC Council keyless public vote search parser', () => {
  it('builds request payloads and groups member votes including member-level voice votes', () => {
    expect(dcVoteSearchPayload(26, '2026-12-01', '2026-12-31')).toEqual({
      councilPeriod: 26,
      startDate: '2026-12-01',
      endDate: '2026-12-31',
      pageNumber: 1,
      pageSize: 500,
    });

    const body = JSON.stringify({
      Data: [
        {
          LegislationNumber: 'B26-0142',
          DateOfVote: '12/15/2026',
          ReadingDescription: 'Final Reading',
          VoteType: 'Voice Vote',
          VoteResult: 'Approved',
          CouncilPeriod: 26,
          MemberName: 'Phil Mendelson',
          Vote: 'Yes',
        },
        {
          LegislationNumber: 'B26-0142',
          DateOfVote: '12/15/2026',
          ReadingDescription: 'Final Reading',
          VoteType: 'Voice Vote',
          VoteResult: 'Approved',
          CouncilPeriod: 26,
          MemberName: 'Brianne Nadeau',
          Vote: 'No',
        },
        {
          LegislationNumber: 'B26-0142',
          DateOfVote: '12/15/2026',
          ReadingDescription: 'Final Reading',
          VoteType: 'Voice Vote',
          VoteResult: 'Approved',
          CouncilPeriod: 26,
          MemberName: 'Charles Allen',
          Vote: 'Absent',
        },
      ],
    });

    const result = parseRollCalls([{ url: DC_COUNCIL_SEARCH_URL, body }], sampleContext());
    expect(result.rollCalls).toHaveLength(1);
    expect(result.rollCalls[0]?.billIdentifier).toBe('B26-0142');
    expect(result.rollCalls[0]?.motionText).toBe('Final Reading (Voice Vote)');
    expect(result.rows.opencivicdata_voteevent[0]?.bill_id).toBe('ocd-bill/b26-142');
    expect(result.rows.opencivicdata_voteevent[0]?.result).toBe('pass');
    expect(result.rows.opencivicdata_personvote).toHaveLength(3);
    expect(result.rows.opencivicdata_personvote.map((v) => v['option'])).toEqual([
      'yes',
      'no',
      'other',
    ]);
  });
});
