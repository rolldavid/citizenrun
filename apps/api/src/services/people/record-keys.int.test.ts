import { insertMoneyPersonCycle, insertPerson } from '@citizenrun/db/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { insertCoveredCycle } from '../funding/testing/worked-examples.ts';
import { personFunding } from './record-keys.ts';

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
});
