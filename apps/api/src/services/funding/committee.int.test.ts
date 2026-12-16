import type { Db } from '@citizenrun/db';
import {
  insertDonorCategory,
  insertMoneyCategoryBreakdown,
  insertMoneyScope,
  insertPerson,
  insertStateLobbyingRow,
} from '@citizenrun/db/testing';
import { CommitteeDetailSchema } from '@citizenrun/shared';
import type { CommitteeDetail } from '@citizenrun/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { earlyInMinute, expectEnvelope, okBody } from './testing/routes.ts';
import { insertFederalScope, insertGiver, turnFundingOn } from './testing/worked-examples.ts';
import type { FixtureCommittee } from './testing/worked-examples.ts';

// E-FND-03's `stateLobbying` (D-942): the employer years a review linked to the committee's entity.
// Fixture rows in the made-up scopes ZY and ZZ, employers `Fixture Employer <n>`; no real record.

const HOSTS = ['data.example.test'];
const SPELLING_MARKER = 'ZQXLOBBYISTMARKER';
const COMMITTEE: FixtureCommittee = { fecId: 'C99030001', name: 'Fixture Lobbying PAC', type: 'Q' };
const OTHER: FixtureCommittee = { fecId: 'C99030002', name: 'Fixture Other PAC', type: 'Q' };

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp();
  earlyInMinute(testApp);
  await insertFederalScope(testApp.deps.db);
});

async function stateScope(db: Db, scope: string): Promise<void> {
  await insertMoneyScope(db, {
    scope,
    windowRule: 'latest_campaign',
    ruleM: null,
    officialHosts: HOSTS,
    stateSiteUrl: 'https://data.example.test/search',
    cycles: [2025],
    currentCycle: 2025,
  });
}

async function committeeOf(fecId: string): Promise<CommitteeDetail> {
  return CommitteeDetailSchema.parse(
    await okBody(await testApp.request.get(`/v1/committees/${fecId}`)),
  );
}

describe("a committee's state lobbying", () => {
  it("an employer linked to the committee's entity is listed with its cross-check", async () => {
    const db = testApp.deps.db;
    await stateScope(db, 'ZY');
    await stateScope(db, 'ZZ');
    await turnFundingOn(testApp);
    const entity = await insertGiver(db, COMMITTEE);
    const other = await insertGiver(db, OTHER);
    const person = await insertPerson(db);
    await insertStateLobbyingRow(db, {
      entityId: entity.id,
      sourceKey: 'lobby:ZZ:zz-fixture:e-2024',
      year: 2024,
      employerDisplayName: 'Fixture Employer Reviewed',
      employerNamesAsFiled: [`${SPELLING_MARKER} LLC`],
    });
    await insertStateLobbyingRow(db, {
      entityId: entity.id,
      sourceKey: 'lobby:ZZ:zz-fixture:e-2025',
      year: 2025,
      employerDisplayName: 'Fixture Employer Reviewed',
      crossCheck: 'conflict',
      crossCheckCents: 1_250_000,
    });
    await insertStateLobbyingRow(db, {
      entityId: entity.id,
      scope: 'ZY',
      sourceKey: 'lobby:ZY:zz-fixture:e-2025',
      year: 2025,
      employerDisplayName: 'Fixture Employer Reviewed',
      crossCheck: 'agrees',
      crossCheckCents: 1_230_000,
    });
    await insertStateLobbyingRow(db, {
      entityId: entity.id,
      personId: person.id,
      sourceKey: 'lobby:ZZ:zz-fixture:official',
    });
    await insertStateLobbyingRow(db, {
      entityId: entity.id,
      sourceKey: 'lobby:ZZ:zz-fixture:elsewhere',
      sourceUrl: 'https://elsewhere.example.org/resource/zz-fixture.json',
    });
    await insertStateLobbyingRow(db, {
      entityId: other.id,
      sourceKey: 'lobby:ZZ:zz-fixture:other',
    });

    const page = await committeeOf(COMMITTEE.fecId);
    expect(page.stateLobbying).toEqual([
      {
        scope: 'ZY',
        year: 2025,
        employerName: 'Fixture Employer Reviewed',
        compensationCents: 1_200_000,
        expensesCents: 30_000,
        crossCheck: 'agrees',
        crossCheckCents: 1_230_000,
        sourceUrl: 'https://data.example.test/resource/zz-fixture.json',
        checkedAt: expect.stringMatching(/Z$/) as unknown,
      },
      expect.objectContaining({
        scope: 'ZZ',
        year: 2025,
        crossCheck: 'conflict',
        crossCheckCents: 1_250_000,
      }),
      expect.objectContaining({
        scope: 'ZZ',
        year: 2024,
        crossCheck: 'single_source',
        crossCheckCents: null,
      }),
    ]);
    expect(JSON.stringify(page).toUpperCase()).not.toContain(SPELLING_MARKER);
    const logged = testApp.logs.filter((l) => l.parsed['event'] === 'funding.link_invalid');
    expect(logged.map((l) => l.parsed['key'])).toEqual(['lobby:ZZ:zz-fixture:elsewhere']);
  });

  it('none gives []', async () => {
    const db = testApp.deps.db;
    await stateScope(db, 'ZZ');
    await turnFundingOn(testApp);
    await insertGiver(db, COMMITTEE);
    const other = await insertGiver(db, OTHER);
    await insertStateLobbyingRow(db, { entityId: other.id });
    expect((await committeeOf(COMMITTEE.fecId)).stateLobbying).toEqual([]);
  });

  it('funding off: 404, and nothing is sent', async () => {
    const db = testApp.deps.db;
    await stateScope(db, 'ZZ');
    const entity = await insertGiver(db, COMMITTEE);
    await insertStateLobbyingRow(db, { entityId: entity.id });
    await expectEnvelope(
      await testApp.request.get(`/v1/committees/${COMMITTEE.fecId}`),
      'not_found',
    );
  });
});

describe("a committee's sources", () => {
  it('sources newest cycle first', async () => {
    const db = testApp.deps.db;
    await turnFundingOn(testApp);
    await insertDonorCategory(db, { code: 'naics-11', sort: 10 });
    const entity = await insertGiver(db, COMMITTEE);
    const other = await insertGiver(db, OTHER);
    const ref = { id: entity.id, sourceKey: entity.sourceKey, fecCommitteeId: COMMITTEE.fecId };
    await insertMoneyCategoryBreakdown(db, { entity: ref, cycle: 2024 });
    await insertMoneyCategoryBreakdown(db, { entity: ref, givers: 'committees' });
    await insertMoneyCategoryBreakdown(db, { entity: ref });
    await insertMoneyCategoryBreakdown(db, {
      entity: { id: other.id, sourceKey: other.sourceKey, fecCommitteeId: OTHER.fecId },
    });

    const page = await committeeOf(COMMITTEE.fecId);
    expect(page.sources.map((s) => s.cycle)).toEqual([2026, 2024]);
    expect(page.sources[0]?.individuals?.lines.map((l) => l.code)).toEqual(['naics-11']);
    expect(page.sources[0]?.committees?.givers).toBe('committees');
    expect(page.sources[1]?.committees).toBeNull();
    expect((await committeeOf(OTHER.fecId)).sources).toHaveLength(1);
  });

  it('a committee with no breakdown sends []', async () => {
    const db = testApp.deps.db;
    await turnFundingOn(testApp);
    await insertGiver(db, COMMITTEE);
    expect((await committeeOf(COMMITTEE.fecId)).sources).toEqual([]);
  });
});
