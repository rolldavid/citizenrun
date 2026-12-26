import { describe, expect, it } from 'vitest';
import { NameIndex, billKey } from '../common.ts';
import type { NativeContext } from './common.ts';
import { ndAssemblyRollCallsUrl, parseRollCalls } from './nd-rollcalls.ts';

function sampleContext(): NativeContext {
  const houseOrg = 'ocd-organization/nd-house';
  const senateOrg = 'ocd-organization/nd-senate';
  const memberships = new Map([
    ['ocd-person/nd-1', [{ orgId: houseOrg, start: '2025-01-01', end: null }]],
    ['ocd-person/nd-2', [{ orgId: houseOrg, start: '2025-01-01', end: null }]],
    ['ocd-person/nd-3', [{ orgId: senateOrg, start: '2025-01-01', end: null }]],
  ]);
  const names = new NameIndex({
    dumpLinks: [],
    aliases: [],
    memberships,
    roster: [
      { personId: 'ocd-person/nd-1', name: 'Robin Weisz' },
      { personId: 'ocd-person/nd-2', name: 'Karla Rose Hanson' },
      { personId: 'ocd-person/nd-3', name: 'David Hogue' },
    ],
  });
  return {
    chambers: { 'nd-house': houseOrg, 'nd-senate': senateOrg },
    sessions: [{ id: 'sess-70', identifier: '2027', start: '2027-01-05', end: '2027-12-31' }],
    bills: new Map([[billKey('sess-70', 'HB 1001'), 'ocd-bill/nd-hb1001']]),
    names,
  };
}

describe('North Dakota bulk assembly roll_call.json parser', () => {
  it('parses House and Senate calls, links members, and holds mismatched tallies', () => {
    const url = ndAssemblyRollCallsUrl(70, 2027);
    expect(url).toBe('https://ndlegis.gov/api/assembly/70-2027/data/roll_call.json');

    const body = JSON.stringify({
      roll_call: [
        {
          roll_call_id: 101,
          chamber: 'House',
          date: '2027-01-12T10:15:00',
          bill: 'HB1001',
          motion: 'Second reading and final passage',
          result: 'Passed',
          total_yeas: 1,
          total_nays: 1,
          total_absent: 0,
          member_votes: [
            { member_id: 1, name: 'Weisz', vote: 'Yea' },
            { member_id: 2, name: 'Hanson', vote: 'Nay' },
          ],
        },
        {
          roll_call_id: 102,
          chamber: 'Senate',
          date: '2027-01-13',
          bill: 'SB 2001',
          motion: 'Final passage',
          total_yeas: 2,
          total_nays: 0,
          total_absent: 0,
          member_votes: [{ member_id: 3, name: 'Hogue', vote: 'Yea' }],
        },
      ],
    });

    const result = parseRollCalls([{ url, body }], sampleContext());
    expect(result.rollCalls).toHaveLength(2);
    expect(result.rollCalls[0]?.billIdentifier).toBe('HB 1001');
    expect(result.rollCalls[0]?.heldBack).toBeUndefined();
    expect(result.rollCalls[1]?.heldBack).toBe(true);
    expect(result.reports).toHaveLength(1);
    expect(result.rows.opencivicdata_personvote).toHaveLength(3);
  });
});
