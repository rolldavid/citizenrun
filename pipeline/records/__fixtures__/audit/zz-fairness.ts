// The fairness fixture set: preview claims of fixture members in the families of the two issues
// O-43 names and in one other family, in the House and the Senate, with one fast-track vote.
import type { BIssueFamily, BPositionClaim, BRollCall } from '@citizenrun/shared/kinds';
import {
  fixtureClaim,
  fixtureFamilyRow,
  fixtureLabel,
  fixturePerson,
  fixtureRollCall,
} from './zz-synthetic-body.ts';

export const ISRAEL_FAMILY = 'defund-israel.fixture-full-a';
export const M4A_FAMILY = 'medicare-for-all.fixture-full-b';
export const OTHER_FAMILY = 'climate.fixture-small-a';
export const FAIRNESS_FIXTURE_ISSUES = ['defund-israel', 'medicare-for-all'] as const;

export type FairnessFixture = {
  families: BIssueFamily[];
  rollCalls: BRollCall[];
  claims: BPositionClaim[];
};

export function fairnessFixture(): FairnessFixture {
  const families = [
    fixtureFamilyRow(ISRAEL_FAMILY, 1),
    fixtureFamilyRow(M4A_FAMILY, 2),
    fixtureFamilyRow(OTHER_FAMILY, 3),
  ];
  const israel = [1, 2, 3].map((n) =>
    fixtureLabel({ measure: 5000 + n, familyId: ISRAEL_FAMILY, yesMeans: 'advances' }),
  );
  const m4a = [4, 5, 9].map((n) =>
    fixtureLabel({ measure: 5000 + n, familyId: M4A_FAMILY, yesMeans: 'reverses' }),
  );
  const other = [6, 7, 8].map((n) =>
    fixtureLabel({ measure: 5000 + n, familyId: OTHER_FAMILY, yesMeans: 'advances' }),
  );
  const house = (n: number): BRollCall =>
    fixtureRollCall({ bodyKey: 'us-house', measure: 5000 + n, date: '2025-04-01' });
  const senateFastTrack: BRollCall = {
    ...fixtureRollCall({ bodyKey: 'us-senate', measure: 5001, date: '2025-05-01' }),
    kind: 'fast_track',
    fast_track_statute: 'aeca_36b',
    motion_text: 'On the Motion to Discharge',
  };
  const senate = (n: number): BRollCall =>
    fixtureRollCall({ bodyKey: 'us-senate', measure: 5000 + n, date: '2025-05-01' });
  const rollCalls = [
    ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map(house),
    senateFastTrack,
    senate(2),
    senate(3),
  ];
  const byKey = new Map(rollCalls.map((rollCall) => [rollCall.source_key, rollCall]));
  const at = (bodyKey: 'us-house' | 'us-senate', n: number): BRollCall => {
    const chamber = bodyKey === 'us-house' ? 'house' : 'senate';
    const rollCall = byKey.get(`${chamber}:119:1:${String(5000 + n)}`);
    if (rollCall === undefined) throw new RangeError('fixture roll call');
    return rollCall;
  };
  const israelVotes = (bodyKey: 'us-house' | 'us-senate', vote: 'yes' | 'no') =>
    israel.map((label, k) => ({ label, rollCall: at(bodyKey, k + 1), vote }));
  const claims = [
    // Two House members print the same count line.
    fixtureClaim({ person: fixturePerson(1), bodyKey: 'us-house', familyId: ISRAEL_FAMILY, votes: israelVotes('us-house', 'yes') }),
    fixtureClaim({ person: fixturePerson(2), bodyKey: 'us-house', familyId: ISRAEL_FAMILY, votes: israelVotes('us-house', 'yes') }),
    fixtureClaim({ person: fixturePerson(3), bodyKey: 'us-house', familyId: ISRAEL_FAMILY, votes: israelVotes('us-house', 'no') }),
    // A senator with a fast-track vote: its note is not a fairness row.
    fixtureClaim({ person: fixturePerson(4), bodyKey: 'us-senate', familyId: ISRAEL_FAMILY, votes: israelVotes('us-senate', 'yes') }),
    fixtureClaim({
      person: fixturePerson(5),
      bodyKey: 'us-house',
      familyId: M4A_FAMILY,
      votes: m4a.map((label, k) => ({ label, rollCall: at('us-house', [4, 5, 9][k] ?? 0), vote: 'no' as const })),
    }),
    // A family of another issue: never a fairness row.
    fixtureClaim({
      person: fixturePerson(6),
      bodyKey: 'us-house',
      familyId: OTHER_FAMILY,
      votes: other.map((label, k) => ({ label, rollCall: at('us-house', k + 6), vote: 'yes' as const })),
    }),
  ];
  return { families, rollCalls, claims };
}
