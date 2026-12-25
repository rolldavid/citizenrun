import { insertMoneyPersonCycle, insertPerson, insertRecordHold } from '@citizenrun/db/testing';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { insertCoveredCycle } from '../funding/testing/worked-examples.ts';
import { insertM16FundingFixture } from '../funding/testing/m16-funding-fixture.ts';
import {
  insertFormerSenator,
  insertM16RecordFixture,
  insertRecordFixture,
} from '../records/testing/record-fixture.ts';
import type { RecordFixture } from '../records/testing/record-fixture.ts';
import { personFunding, personRecordKey } from './record-keys.ts';

// PersonDetail.funding: the person's default period when it is covered, behind funding_on.

type RecordContext = Parameters<typeof personFunding>[1];

const ON: RecordContext = {
  switches: { fundingOn: true, recordsOn: false, topicLinesOn: false },
  scopeRules: new Map(),
  moneyScopes: new Map([['federal', { loadedCycles: [2024, 2026], topicLinesLive: false }]]),
};
const OFF: RecordContext = {
  ...ON,
  switches: { fundingOn: false, recordsOn: false, topicLinesOn: false },
};

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp();
});

async function person() {
  const row = await insertPerson(testApp.deps.db);
  return { row, ref: { id: row.id, sourceKey: row.sourceKey } };
}

describe('personFunding', () => {
  it('funding is null with the switch off', async () => {
    const { row, ref } = await person();
    await insertCoveredCycle(testApp.deps.db, ref);
    expect(await personFunding(testApp.deps.db, OFF, row.id)).toBeNull();
    const unloaded: RecordContext = { ...ON, moneyScopes: new Map() };
    expect(await personFunding(testApp.deps.db, unloaded, row.id)).toBeNull();
  });

  it('a covered default period gives its cycle', async () => {
    const { row, ref } = await person();
    await insertCoveredCycle(testApp.deps.db, ref, { cycle: 2024, windowFirstCycle: 2024 });
    await insertCoveredCycle(testApp.deps.db, ref, { windowFirstCycle: 2024 });
    expect(await personFunding(testApp.deps.db, ON, row.id)).toEqual({ cycle: 2026 });
  });

  it('no covered period gives a null cycle', async () => {
    const { row, ref } = await person();
    await insertMoneyPersonCycle(testApp.deps.db, {
      person: ref,
      coverage: 'window_gap',
      campaignReportFiled: true,
    });
    expect(await personFunding(testApp.deps.db, ON, row.id)).toEqual({ cycle: null });
  });

  it('a person with no rows gets a null cycle', async () => {
    const { row } = await person();
    expect(await personFunding(testApp.deps.db, ON, row.id)).toEqual({ cycle: null });
  });

  const STATES: RecordContext = {
    ...ON,
    moneyScopes: new Map([
      ['federal', { loadedCycles: [2024, 2026], topicLinesLive: false }],
      ['WA', { loadedCycles: [2025, 2026], topicLinesLive: false }],
      ['LA', { loadedCycles: [2024], topicLinesLive: false }],
    ]),
  };

  it("a state-only legislator's funding carries the state default period", async () => {
    const m = await insertM16FundingFixture(testApp.deps.db);
    expect(await personFunding(testApp.deps.db, STATES, m.laLegislator.id)).toEqual({
      cycle: 2024,
    });
    expect(await personFunding(testApp.deps.db, STATES, m.waLegislator.id)).toEqual({
      cycle: 2026,
    });
    // A state scope that is not loaded is not the person's default scope.
    expect(await personFunding(testApp.deps.db, ON, m.laLegislator.id)).toEqual({ cycle: null });
  });

  it('a person with both scopes carries the federal default period', async () => {
    const m = await insertM16FundingFixture(testApp.deps.db);
    await testApp.deps.db.execute(
      sql`update money_person_cycles set cycle = 2025, window_first_cycle = 2025
          where person_id = ${m.federalAndWa.id}::uuid and scope = 'WA'`,
    );
    expect(await personFunding(testApp.deps.db, STATES, m.federalAndWa.id)).toEqual({
      cycle: 2026,
    });
  });

  const LOCALS: RecordContext = {
    ...ON,
    moneyScopes: new Map([
      ['federal', { loadedCycles: [2024, 2026], topicLinesLive: false }],
      ['ZZ', { loadedCycles: [2024], topicLinesLive: false }],
      ['WA-SEA', { loadedCycles: [2025], topicLinesLive: false }],
    ]),
  };

  /** A covered period of a state or local scope. */
  async function coveredScopeCycle(
    ref: { id: string; sourceKey: string },
    scope: string,
    cycle: number,
  ): Promise<void> {
    await insertMoneyPersonCycle(testApp.deps.db, {
      person: ref,
      scope,
      cycle,
      windowFirstCycle: cycle,
      windowFrom: `${String(cycle - 1)}-01-01`,
      windowTo: `${String(cycle)}-12-31`,
      coverage: 'covered',
      campaignReportFiled: true,
      candidateIdsChecked: true,
    });
  }

  it('a person with a state and a local scope carries the state default period', async () => {
    const { row, ref } = await person();
    // WA-SEA sorts before ZZ by code; the state scope is still the default.
    await coveredScopeCycle(ref, 'WA-SEA', 2025);
    await coveredScopeCycle(ref, 'ZZ', 2024);
    expect(await personFunding(testApp.deps.db, LOCALS, row.id)).toEqual({ cycle: 2024 });
  });

  it('a person with only a local scope carries its default period', async () => {
    const { row, ref } = await person();
    await coveredScopeCycle(ref, 'WA-SEA', 2025);
    expect(await personFunding(testApp.deps.db, LOCALS, row.id)).toEqual({ cycle: 2025 });
  });
});

// PersonDetail.record: the person's coverage, and the counts of a directed body after holds.
describe('personRecordKey', () => {
  const DIRECTED: RecordContext = {
    switches: { fundingOn: false, recordsOn: true, topicLinesOn: false },
    scopeRules: new Map([['US', { lists: 'on', directions: 'on' }]]),
    moneyScopes: new Map(),
  };
  const LISTED: RecordContext = {
    ...DIRECTED,
    scopeRules: new Map([['US', { lists: 'on', directions: 'off' }]]),
  };
  const RECORDS_OFF: RecordContext = {
    ...DIRECTED,
    switches: { fundingOn: false, recordsOn: false, topicLinesOn: false },
  };

  let f: RecordFixture;

  beforeEach(async () => {
    f = await insertRecordFixture(testApp.deps.db);
  });

  async function holdMeasure(index: number): Promise<void> {
    const m = f.measures[index];
    if (m === undefined) {
      throw new Error('no such fixture measure');
    }
    await insertRecordHold(testApp.deps.db, {
      targetType: 'measure_label',
      targetKey: m.key,
      targetId: m.id,
      measureId: m.id,
    });
  }

  it('record is null with records off', async () => {
    expect(await personRecordKey(testApp.deps.db, RECORDS_OFF, f.member.id)).toBeNull();
  });

  it('record is null for a person with no record scope', async () => {
    const { row } = await person();
    expect(await personRecordKey(testApp.deps.db, DIRECTED, row.id)).toBeNull();
    // A scope whose lists rule is off shows no Record section either.
    const hidden: RecordContext = {
      ...DIRECTED,
      scopeRules: new Map([['US', { lists: 'off', directions: 'off' }]]),
    };
    expect(await personRecordKey(testApp.deps.db, hidden, f.member.id)).toBeNull();
  });

  it('a directed member gets counted votes and topics with counts of three or more', async () => {
    const db = testApp.deps.db;
    // Six advancing measures, all yes: six roll calls on one topic.
    expect(await personRecordKey(db, DIRECTED, f.member.id)).toEqual({
      coverage: 'covered',
      countedVotes: 6,
      topicsWithCounts: 1,
    });
    // Four held leave two counted votes, below the three a topic needs.
    for (const index of [0, 1, 2, 3]) {
      await holdMeasure(index);
    }
    expect(await personRecordKey(db, DIRECTED, f.member.id)).toEqual({
      coverage: 'covered',
      countedVotes: 2,
      topicsWithCounts: 0,
    });
  });

  it('a listed member gets coverage and null counts', async () => {
    expect(await personRecordKey(testApp.deps.db, LISTED, f.member.id)).toEqual({
      coverage: 'covered',
      countedVotes: null,
      topicsWithCounts: null,
    });
  });

  it('a held measure lowers counted votes at once', async () => {
    const db = testApp.deps.db;
    expect((await personRecordKey(db, DIRECTED, f.other.id))?.countedVotes).toBe(6);
    await holdMeasure(0);
    expect((await personRecordKey(db, DIRECTED, f.other.id))?.countedVotes).toBe(5);
    expect((await personRecordKey(db, DIRECTED, f.member.id))?.countedVotes).toBe(5);
  });

  it('a candidate for a covered office reads no_covered_office', async () => {
    expect(await personRecordKey(testApp.deps.db, DIRECTED, f.candidate.id)).toEqual({
      coverage: 'no_covered_office',
      countedVotes: null,
      topicsWithCounts: null,
    });
  });
});

describe('personRecordKey: earlier offices', () => {
  const BOTH: RecordContext = {
    switches: { fundingOn: false, recordsOn: true, topicLinesOn: false },
    scopeRules: new Map([
      ['US', { lists: 'on', directions: 'on' }],
      ['ZZ', { lists: 'on', directions: 'on' }],
    ]),
    moneyScopes: new Map(),
  };

  it('an earlier office alone gives its coverage and never a count', async () => {
    const db = testApp.deps.db;
    const m = await insertM16RecordFixture(db);
    const former = await insertFormerSenator(db, m, 'Former Senator');
    expect(await personRecordKey(db, BOTH, former.id)).toEqual({
      coverage: 'prior_office_only',
      countedVotes: null,
      topicsWithCounts: null,
    });
    // The senate's seven counted votes stay out of the sitting member's count.
    expect((await personRecordKey(db, BOTH, m.member.id))?.countedVotes).toBe(6);
  });
});
