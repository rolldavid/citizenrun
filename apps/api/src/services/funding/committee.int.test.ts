import {
  insertDonorCategory,
  insertMoneyCategoryBreakdown,
  insertPerson,
  insertStateLobbyingRow,
} from '@citizenrun/db/testing';
import { CommitteeDetailSchema } from '@citizenrun/shared';
import type { CommitteeDetail } from '@citizenrun/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { resetRecordContextCache, resolveRecordContext } from '../records/context.ts';
import { buildCommitteeDetail } from './committee.ts';
import { earlyInMinute, expectEnvelope, okBody } from './testing/routes.ts';
import {
  insertFederalScope,
  insertGiver,
  turnFundingOff,
  turnFundingOn,
} from './testing/worked-examples.ts';
import type { FixtureCommittee } from './testing/worked-examples.ts';

// E-FND-03's `stateLobbying` (D-942): the employer years a review linked to the committee's entity.
// Fixture rows under real state codes, because the hosts of the filings are kept by state: employers
// `Fixture Employer <n>`; no real record. No state here has a campaign money scope.

const WA_URL = 'https://data.wa.gov/resource/zz-fixture.json';
const WA_PAGE =
  'https://www.pdc.wa.gov/political-disclosure-reporting-data/browse-search-data/lobbyists/employers';
const OH_URL = 'https://www2.jlec-olig.state.oh.us/olac/zz-fixture';
const SPELLING_MARKER = 'ZQXLOBBYISTMARKER';
const COMMITTEE: FixtureCommittee = { fecId: 'C99030001', name: 'Fixture Lobbying PAC', type: 'Q' };
const OTHER: FixtureCommittee = { fecId: 'C99030002', name: 'Fixture Other PAC', type: 'Q' };

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp();
  earlyInMinute(testApp);
  await insertFederalScope(testApp.deps.db);
});

/** The committee's page built with the lobbying switch on. */
async function withLobbying(fecId: string): Promise<CommitteeDetail> {
  resetRecordContextCache();
  const { deps } = testApp;
  const record = await resolveRecordContext(deps, deps.clock.now());
  const ctx = {
    ...record,
    switches: { ...record.switches, lobbyingOn: true },
    log: deps.logger,
  };
  return CommitteeDetailSchema.parse(await buildCommitteeDetail(deps.db, ctx, fecId));
}

async function committeeOf(fecId: string): Promise<CommitteeDetail> {
  return CommitteeDetailSchema.parse(
    await okBody(await testApp.request.get(`/v1/committees/${fecId}`)),
  );
}

describe("a committee's state lobbying", () => {
  it("an employer linked to the committee's entity is listed with its cross-check", async () => {
    const db = testApp.deps.db;
    await turnFundingOn(testApp);
    const entity = await insertGiver(db, COMMITTEE);
    const other = await insertGiver(db, OTHER);
    const person = await insertPerson(db);
    await insertStateLobbyingRow(db, {
      entityId: entity.id,
      scope: 'WA',
      sourceUrl: WA_URL,
      sourceKey: 'lobby:WA:zz-fixture:e-2024',
      year: 2024,
      employerDisplayName: 'Fixture Employer Reviewed',
      employerNamesAsFiled: [`${SPELLING_MARKER} LLC`],
    });
    await insertStateLobbyingRow(db, {
      entityId: entity.id,
      scope: 'WA',
      sourceUrl: WA_URL,
      sourceKey: 'lobby:WA:zz-fixture:e-2025',
      year: 2025,
      employerDisplayName: 'Fixture Employer Reviewed',
      crossCheck: 'conflict',
      crossCheckCents: 1_250_000,
    });
    await insertStateLobbyingRow(db, {
      entityId: entity.id,
      scope: 'OH',
      sourceUrl: OH_URL,
      sourceKey: 'lobby:OH:zz-fixture:e-2025',
      year: 2025,
      employerDisplayName: 'Fixture Employer Reviewed',
      crossCheck: 'agrees',
      crossCheckCents: 1_230_000,
    });
    await insertStateLobbyingRow(db, {
      entityId: entity.id,
      personId: person.id,
      scope: 'WA',
      sourceUrl: WA_URL,
      sourceKey: 'lobby:WA:zz-fixture:official',
    });
    await insertStateLobbyingRow(db, {
      entityId: entity.id,
      scope: 'WA',
      sourceKey: 'lobby:WA:zz-fixture:elsewhere',
      sourceUrl: 'https://elsewhere.example.org/resource/zz-fixture.json',
    });
    await insertStateLobbyingRow(db, {
      entityId: other.id,
      scope: 'WA',
      sourceUrl: WA_URL,
      sourceKey: 'lobby:WA:zz-fixture:other',
    });

    const page = await withLobbying(COMMITTEE.fecId);
    expect(page.stateLobbying).toEqual([
      {
        scope: 'OH',
        year: 2025,
        employerName: 'Fixture Employer Reviewed',
        compensationCents: 1_200_000,
        expensesCents: 30_000,
        crossCheck: 'agrees',
        crossCheckCents: 1_230_000,
        sourceUrl: OH_URL,
        checkedAt: expect.stringMatching(/Z$/) as unknown,
      },
      expect.objectContaining({
        scope: 'WA',
        year: 2025,
        crossCheck: 'conflict',
        crossCheckCents: 1_250_000,
        // Read from an API's answer: the state's page stands in its place.
        sourceUrl: WA_PAGE,
      }),
      expect.objectContaining({
        scope: 'WA',
        year: 2024,
        crossCheck: 'single_source',
        crossCheckCents: null,
      }),
    ]);
    expect(JSON.stringify(page).toUpperCase()).not.toContain(SPELLING_MARKER);
    const logged = testApp.logs.filter((l) => l.parsed['event'] === 'funding.link_invalid');
    expect(logged.map((l) => l.parsed['key'])).toEqual(['lobby:WA:zz-fixture:elsewhere']);
  });

  it('nothing is sent while the lobbying switch is off', async () => {
    const db = testApp.deps.db;
    await turnFundingOn(testApp);
    const entity = await insertGiver(db, COMMITTEE);
    await insertStateLobbyingRow(db, { entityId: entity.id, scope: 'WA', sourceUrl: WA_URL });
    expect((await committeeOf(COMMITTEE.fecId)).stateLobbying).toEqual([]);
    expect((await withLobbying(COMMITTEE.fecId)).stateLobbying).toHaveLength(1);
  });

  it('none gives []', async () => {
    const db = testApp.deps.db;
    await turnFundingOn(testApp);
    await insertGiver(db, COMMITTEE);
    const other = await insertGiver(db, OTHER);
    await insertStateLobbyingRow(db, { entityId: other.id, scope: 'WA', sourceUrl: WA_URL });
    expect((await withLobbying(COMMITTEE.fecId)).stateLobbying).toEqual([]);
  });

  it('funding off: 404, and nothing is sent', async () => {
    const db = testApp.deps.db;
    await turnFundingOff(testApp);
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
    // The same as sentences: the newest period with both kinds of givers, the older with one.
    expect(
      page.sourceLines?.map((s) => [s.cycle, s.individuals !== null, s.committees !== null]),
    ).toEqual([
      [2026, true, true],
      [2024, true, false],
    ]);
    expect((await committeeOf(OTHER.fecId)).sources).toHaveLength(1);
  });

  it('a committee with no breakdown sends []', async () => {
    const db = testApp.deps.db;
    await turnFundingOn(testApp);
    await insertGiver(db, COMMITTEE);
    const bare = await committeeOf(COMMITTEE.fecId);
    expect(bare.sources).toEqual([]);
    expect(bare.sourceLines).toEqual([]);
  });
});
