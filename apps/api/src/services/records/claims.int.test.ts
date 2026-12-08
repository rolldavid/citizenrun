import type { Db } from '@citizenrun/db';
import { issueFamilies } from '@citizenrun/db/records';
import type { FamilyRow } from '@citizenrun/db/records';
import {
  captureStatements,
  insertPerson,
  insertRecordHold,
  insertRecordOverride,
} from '@citizenrun/db/testing';
import { countClaim, recomputeClaim } from '@citizenrun/shared/record';
import type { EvidenceVote, ReadTimeChanges } from '@citizenrun/shared/record';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { loadShownClaims, remainingCountedVotes } from './claims.ts';
import type { ShownClaim } from './claims.ts';
import { insertRecordFixture } from './testing/record-fixture.ts';
import type { RecordFixture } from './testing/record-fixture.ts';

// TEST-records-claim-rule's parity with the pipeline and TEST-record-disputes, on the shared
// record fixture: member A 6 of 6 advancing yes (`mostly_for`), member B 4 of 5 advancing and 0 of
// 1 reversing (no category).

let testApp: TestApp;
let db: Db;
let f: RecordFixture;
let families: Map<string, FamilyRow>;

beforeEach(async () => {
  testApp = await createTestApp();
  db = testApp.deps.db;
  f = await insertRecordFixture(db);
  families = new Map((await issueFamilies(db)).map((family) => [family.id, family]));
});

function measure(index: number) {
  const found = f.measures[index];
  if (found === undefined) {
    throw new Error('no such fixture measure');
  }
  return found;
}

async function shown(): Promise<{ member: ShownClaim; other: ShownClaim }> {
  const claims = await loadShownClaims(
    db,
    [
      { personId: f.member.id, personKey: f.member.key, bodyIds: [f.bodyId] },
      { personId: f.other.id, personKey: f.other.key, bodyIds: [f.bodyId] },
    ],
    families,
  );
  const [member] = claims.get(f.member.id) ?? [];
  const [other] = claims.get(f.other.id) ?? [];
  if (member === undefined || other === undefined) {
    throw new Error('expected both claims');
  }
  return { member, other };
}

async function holdMeasure(index: number): Promise<void> {
  const m = measure(index);
  await insertRecordHold(db, {
    targetType: 'measure_label',
    targetKey: m.key,
    targetId: m.id,
    measureId: m.id,
  });
}

function overrideVote(index: number, value: Record<string, unknown>) {
  const m = measure(index);
  return insertRecordOverride(db, {
    targetType: 'member_vote',
    targetKey: `${m.rollCallKey}|${f.member.key}`,
    targetId: m.id,
    personId: f.member.id,
    measureId: m.id,
    action: String(value.action),
    value,
  });
}

describe('loadShownClaims', () => {
  it('with no hold or override the recomputed counts equal the stored claim', async () => {
    const claims = await shown();
    const stored = await db.execute<{
      source_key: string;
      advances_for: number;
      advances_of: number;
      reverses_for: number;
      reverses_of: number;
      k_side: number;
      m_counted: number;
      category: string | null;
    }>(
      sql`select source_key, advances_for, advances_of, reverses_for, reverses_of, k_side,
                 m_counted, category
          from position_claims order by source_key`,
      'objects',
    );
    for (const claim of [claims.member, claims.other]) {
      const row = stored.find((found) => found.source_key === claim.claim.sourceKey);
      const { counts } = claim.recomputed;
      expect({
        advancesFor: counts.advances.for,
        advancesOf: counts.advances.of,
        reversesFor: counts.reverses.for,
        reversesOf: counts.reverses.of,
        kSide: counts.kSide,
        mCounted: counts.mCounted,
        category: counts.category,
      }).toEqual({
        advancesFor: row?.advances_for,
        advancesOf: row?.advances_of,
        reversesFor: row?.reverses_for,
        reversesOf: row?.reverses_of,
        kSide: row?.k_side,
        mCounted: row?.m_counted,
        category: row?.category,
      });
      expect(claim.recomputed.underReview).toBe(false);
      expect(claim.recomputed.heldCount).toBe(0);
      expect(claim.family.sourceKey).toBe(f.familyKey);
    }
    expect(claims.member.recomputed.counts.category).toBe('mostly_for');
    expect(claims.other.recomputed.counts).toMatchObject({
      advances: { for: 4, of: 5 },
      reverses: { for: 0, of: 1 },
      kSide: 5,
      mCounted: 6,
      category: null,
    });
    expect(claims.member.countedRollCallKeys).toEqual(
      f.measures.slice(0, 6).map((m) => m.rollCallKey),
    );
  });

  it("a held measure leaves every member's counts at once and the category can fall away", async () => {
    await holdMeasure(0);
    let claims = await shown();
    expect(claims.member.recomputed.counts).toMatchObject({ mCounted: 5, category: 'mostly_for' });
    expect(claims.member.recomputed.counts.advances).toEqual({ for: 5, of: 5 });
    expect(claims.member.recomputed.heldCount).toBe(1);
    expect(claims.other.recomputed.counts.mCounted).toBe(5);
    expect(claims.member.countedRollCallKeys).not.toContain(measure(0).rollCallKey);
    await holdMeasure(1);
    claims = await shown();
    expect(claims.member.recomputed.counts).toMatchObject({ mCounted: 4, category: null });
  });

  it("a held member vote leaves one member's counts only", async () => {
    const m = measure(0);
    await insertRecordHold(db, {
      targetType: 'member_vote',
      targetKey: `${m.rollCallKey}|${f.member.key}`,
      targetId: m.id,
      personId: f.member.id,
      measureId: m.id,
    });
    const claims = await shown();
    expect(claims.member.recomputed.counts.mCounted).toBe(5);
    expect(claims.other.recomputed.counts.mCounted).toBe(6);
  });

  it('a set override flipping the direction moves the vote', async () => {
    const m = measure(0);
    await insertRecordOverride(db, {
      targetType: 'measure_label',
      targetKey: m.key,
      targetId: m.id,
      measureId: m.id,
      action: 'set',
      value: {
        target_type: 'measure_label',
        action: 'set',
        yes_means: 'reverses',
        family_id: f.familyKey,
        clean: 'clean',
      },
    });
    const claims = await shown();
    expect(claims.member.recomputed.counts).toMatchObject({
      advances: { for: 5, of: 5 },
      reverses: { for: 1, of: 1 },
      kSide: 5,
      mCounted: 6,
    });
  });

  it('an override to present adds an absence', async () => {
    await overrideVote(0, { target_type: 'member_vote', action: 'set', option: 'present' });
    const claims = await shown();
    expect(claims.member.recomputed.counts.mCounted).toBe(5);
    expect(claims.member.recomputed.notVoting).toBe(1);
    expect(claims.other.recomputed.notVoting).toBe(0);
  });

  it('a person-wide hold shows every family under review', async () => {
    await insertRecordHold(db, {
      targetType: 'claim',
      targetKey: `${f.member.key}|*`,
      targetId: null,
      personId: f.member.id,
      placedBy: 'split',
    });
    const claims = await shown();
    expect(claims.member.recomputed).toMatchObject({ underReview: true, heldCount: 6 });
    expect(claims.member.recomputed.counts.mCounted).toBe(0);
    expect(claims.member.countedRollCallKeys).toEqual([]);
    expect(claims.other.recomputed.underReview).toBe(false);
  });

  it('twenty people load in four statements', async () => {
    const people = [
      { personId: f.member.id, personKey: f.member.key, bodyIds: [f.bodyId] },
      { personId: f.other.id, personKey: f.other.key, bodyIds: [f.bodyId] },
    ];
    for (let i = 0; i < 18; i += 1) {
      const person = await insertPerson(db);
      people.push({ personId: person.id, personKey: person.sourceKey, bodyIds: [f.bodyId] });
    }
    const { result, statements } = await captureStatements(() =>
      loadShownClaims(db, people, families),
    );
    expect(statements).toHaveLength(4);
    expect(result.size).toBe(20);
    expect(result.get(f.member.id)).toHaveLength(1);
  });
});

describe('remainingCountedVotes', () => {
  const PERSON = 'fixture:people:1';
  const FAMILY = 'rent-housing.fixture-family';
  const votes: EvidenceVote[] = [1, 2, 3, 4, 5, 6].map((n) => ({
    rollCallKey: `house:200:1:${String(n)}`,
    measureKey: `congress:200:hr:${String(n)}`,
    date: `2025-03-1${String(n)}`,
    vote: n === 5 ? 'no' : 'yes',
    yesMeans: n === 6 ? 'reverses' : 'advances',
    fastTrack: n === 2,
    bodyPassed: n !== 3,
    memberVoteKey: `house:200:1:${String(n)}|${PERSON}`,
  }));
  const none: ReadTimeChanges = {
    heldMeasures: new Set(),
    heldMemberVotes: new Set(),
    heldClaims: new Set(),
    labelOverrides: new Map(),
    voteOverrides: new Map(),
  };
  const scenarios: ReadonlyArray<[string, ReadTimeChanges]> = [
    ['nothing', none],
    ['a held measure', { ...none, heldMeasures: new Set(['congress:200:hr:1']) }],
    ['a held vote', { ...none, heldMemberVotes: new Set([`house:200:1:2|${PERSON}`]) }],
    ['a held claim', { ...none, heldClaims: new Set([`${PERSON}|*`]) }],
    [
      'vote overrides',
      {
        ...none,
        voteOverrides: new Map([
          [`house:200:1:1|${PERSON}`, { targetType: 'member_vote', action: 'set', option: 'no' }],
          [
            `house:200:1:3|${PERSON}`,
            { targetType: 'member_vote', action: 'set', option: 'absent' },
          ],
          [`house:200:1:4|${PERSON}`, { targetType: 'member_vote', action: 'withdraw' }],
        ]),
      },
    ],
    [
      'label overrides',
      {
        ...none,
        labelOverrides: new Map([
          ['congress:200:hr:1', { targetType: 'measure_label', action: 'withdraw' }],
          [
            'congress:200:hr:2',
            {
              targetType: 'measure_label',
              action: 'set',
              yesMeans: 'reverses',
              familyId: FAMILY,
              clean: 'clean',
            },
          ],
          [
            'congress:200:hr:3',
            {
              targetType: 'measure_label',
              action: 'set',
              yesMeans: 'advances',
              familyId: 'rent-housing.another-family',
              clean: 'clean',
            },
          ],
          [
            'congress:200:hr:4',
            {
              targetType: 'measure_label',
              action: 'set',
              yesMeans: null,
              familyId: FAMILY,
              clean: 'clean',
            },
          ],
          [
            'congress:200:hr:6',
            {
              targetType: 'measure_label',
              action: 'set',
              yesMeans: 'advances',
              familyId: FAMILY,
              clean: 'mixed',
            },
          ],
        ]),
      },
    ],
  ];

  it('remaining counted votes and recomputeClaim agree on every fixture', () => {
    for (const [, changes] of scenarios) {
      for (const kind of ['votes', 'sponsorship'] as const) {
        const claim = { key: `${PERSON}|us-house|${FAMILY}|${kind}`, personKey: PERSON };
        const remaining = remainingCountedVotes(votes, changes, { ...claim, familyKey: FAMILY });
        const recomputed = recomputeClaim(
          { ...claim, familyId: FAMILY, kind, notVoting: 0, evidence: votes },
          changes,
        );
        expect(countClaim(remaining, kind)).toEqual(recomputed.counts);
      }
    }
    // A change only removes, flips or turns a vote into an absence: never more votes than given.
    for (const [, changes] of scenarios) {
      expect(
        remainingCountedVotes(votes, changes, {
          key: 'k',
          personKey: PERSON,
          familyKey: FAMILY,
        }).length,
      ).toBeLessThanOrEqual(votes.length);
    }
  });
});
