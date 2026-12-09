import type { Db } from '@citizenrun/db';
import { insertRecordHold, insertRecordOverride } from '@citizenrun/db/testing';
import { recomputeClaim } from '@citizenrun/shared/record';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { loadRecordChanges } from './read-changes.ts';
import { insertRecordFixture } from './testing/record-fixture.ts';
import type { RecordFixture } from './testing/record-fixture.ts';

let testApp: TestApp;
let db: Db;
let f: RecordFixture;

const RELEASED = {
  status: 'released',
  releasedAt: new Date('2026-10-01T00:00:00.000Z'),
  releaseReason: 'rejected',
} as const;

beforeEach(async () => {
  testApp = await createTestApp();
  db = testApp.deps.db;
  f = await insertRecordFixture(db);
});

function measure(index: number) {
  const found = f.measures[index];
  if (found === undefined) {
    throw new Error('no such fixture measure');
  }
  return found;
}

function voteKey(index: number, personKey = f.member.key): string {
  return `${measure(index).rollCallKey}|${personKey}`;
}

describe('loadRecordChanges', () => {
  it('only active holds and overrides count', async () => {
    const m0 = measure(0);
    const m1 = measure(1);
    await insertRecordHold(db, {
      targetType: 'measure_label',
      targetKey: m0.key,
      targetId: m0.id,
      measureId: m0.id,
    });
    await insertRecordHold(db, {
      targetType: 'measure_label',
      targetKey: m1.key,
      targetId: m1.id,
      measureId: m1.id,
      ...RELEASED,
    });
    await insertRecordOverride(db, {
      targetType: 'member_vote',
      targetKey: voteKey(2),
      targetId: m0.id,
      personId: f.member.id,
      measureId: measure(2).id,
      action: 'set',
      value: { target_type: 'member_vote', action: 'set', option: 'present' },
    });
    await insertRecordOverride(db, {
      targetType: 'member_vote',
      targetKey: voteKey(3),
      targetId: m0.id,
      personId: f.member.id,
      measureId: measure(3).id,
      action: 'withdraw',
      value: { target_type: 'member_vote', action: 'withdraw' },
      status: 'retired',
      retiredAt: new Date('2026-10-01T00:00:00.000Z'),
      retireReason: 'withdrawn',
    });
    await insertRecordOverride(db, {
      targetType: 'person_quote',
      targetKey: f.quoteKey,
      targetId: m0.id,
      personId: f.member.id,
      value: { target_type: 'person_quote', action: 'withdraw' },
    });
    const changes = await loadRecordChanges(db, {
      measureKeys: [m0.key, m1.key],
      memberVoteKeys: [voteKey(2), voteKey(3)],
      claimKeys: [f.claimKeys.member],
      personKeys: [f.member.key],
      quoteKeys: [f.quoteKey],
    });
    expect([...changes.heldMeasures]).toEqual([m0.key]);
    expect([...changes.voteOverrides.keys()]).toEqual([voteKey(2)]);
    expect(changes.voteOverrides.get(voteKey(2))).toEqual({
      targetType: 'member_vote',
      action: 'set',
      option: 'present',
    });
    expect(changes.heldClaims.size).toBe(0);
    expect([...changes.withdrawnQuotes]).toEqual([f.quoteKey]);
    expect(changes.heldQuotes.size).toBe(0);
  });

  it('a person-wide hold reaches every claim of the person', async () => {
    await insertRecordHold(db, {
      targetType: 'claim',
      targetKey: `${f.member.key}|*`,
      targetId: null,
      personId: f.member.id,
      placedBy: 'split',
    });
    const changes = await loadRecordChanges(db, {
      measureKeys: [],
      memberVoteKeys: [],
      claimKeys: [f.claimKeys.member, f.claimKeys.other],
      personKeys: [f.member.key, f.other.key],
      quoteKeys: [],
    });
    expect([...changes.heldClaims]).toEqual([`${f.member.key}|*`]);
    const claim = {
      key: f.claimKeys.member,
      personKey: f.member.key,
      familyId: f.familyKey,
      kind: 'votes' as const,
      notVoting: 0,
      evidence: [],
    };
    expect(recomputeClaim(claim, changes).underReview).toBe(true);
    expect(
      recomputeClaim({ ...claim, key: f.claimKeys.other, personKey: f.other.key }, changes)
        .underReview,
    ).toBe(false);
  });

  it('an empty key set runs no statement', async () => {
    testApp.resetStatementCount();
    const changes = await loadRecordChanges(db, {
      measureKeys: [],
      memberVoteKeys: [],
      claimKeys: [],
      personKeys: [],
      quoteKeys: [],
    });
    expect(testApp.statementCount()).toBe(0);
    expect(changes.heldMeasures.size + changes.labelOverrides.size).toBe(0);
  });
});
