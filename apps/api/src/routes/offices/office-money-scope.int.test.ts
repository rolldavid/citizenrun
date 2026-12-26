import type { Db } from '@citizenrun/db';
import {
  insertCandidacy,
  insertDistrict,
  insertElection,
  insertJurisdiction,
  insertMoneyPersonCycle,
  insertMoneyScope,
  insertMoneyWinBenchmark,
  insertOffice,
  insertOfficeholder,
  insertPerson,
} from '@citizenrun/db/testing';
import {
  CandidacyViewPageSchema,
  OfficeDetailSchema,
  officeBenchmarkScope,
} from '@citizenrun/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { resetRecordContextCache } from '../../services/records/context.ts';
import { turnRecordSwitches } from '../../services/records/testing/record-fixture.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';

// One rule says which money scope an office's page reads (officeMoneyScope), and every part of the
// page that shows money reads that one: the win path, its card line, the race and the pointers. The
// holder of each office has a period in every scope, each with a year and an amount of its own, so a
// part that reads another scope answers with another year or amount.

const CAMPAIGN = {
  federal: { cycle: 2026, raised: 91_000_000 },
  state: { cycle: 2027, raised: 52_000_000 },
  local: { cycle: 2025, raised: 13_000_000 },
} as const;
const HOST = 'finance.example.test';

let testApp: TestApp;
let db: Db;

beforeEach(async () => {
  resetRecordContextCache();
  testApp = await createTestApp();
  testApp.deps.clock.set(new Date('2026-10-01T17:00:00.000Z'));
  db = testApp.deps.db;
});

async function scopeOf(scope: string, cycle: number): Promise<void> {
  await insertMoneyScope(
    db,
    scope === 'federal'
      ? { cycles: [cycle, cycle + 2], currentCycle: cycle + 2 }
      : {
          scope,
          windowRule: 'two_year_dated',
          ruleM: null,
          officialHosts: [HOST],
          stateSiteUrl: `https://${HOST}/${scope}`,
          cycles: [cycle],
          currentCycle: cycle,
        },
  );
}

/** An office whose holder runs again, with a campaign in every scope there is a file of. */
async function officeWith(input: {
  officeTypeId: string;
  kind: 'nation' | 'state' | 'city';
  level: 'federal' | 'state' | 'local';
  state: string;
  scopes: Readonly<Record<string, (typeof CAMPAIGN)[keyof typeof CAMPAIGN]>>;
}) {
  const { kind, level, state } = input;
  const jurisdiction = await insertJurisdiction(db, { kind, state });
  const district = await insertDistrict(db, { jurisdictionId: jurisdiction.id, level });
  const office = await insertOffice(db, {
    officeTypeId: input.officeTypeId,
    jurisdictionId: jurisdiction.id,
    districtId: district.id,
  });
  const person = await insertPerson(db, { name: 'Fixture Holder' });
  await insertOfficeholder(db, {
    officeId: office.id,
    personId: person.id,
    termEnd: '2026-12-31',
  });
  const election = await insertElection(db, { officeId: office.id, electionDate: '2026-11-03' });
  await insertCandidacy(db, { electionId: election.id, personId: person.id, status: 'on_ballot' });
  for (const [scope, { cycle, raised }] of Object.entries(input.scopes)) {
    await scopeOf(scope, cycle);
    await insertMoneyPersonCycle(db, {
      person,
      scope,
      cycle,
      officeId: office.id,
      ...(scope === 'federal' ? {} : { windowFrom: '2024-01-01', windowTo: '2027-12-31' }),
      coverage: 'covered',
      campaignReportFiled: true,
      totalReceiptsCents: raised,
    });
  }
  // The group's middle campaign, one in each scope it could be read in.
  for (const [scope, median] of [
    ['federal', 1],
    [state, 2],
  ] as const) {
    await insertMoneyWinBenchmark(db, {
      scope,
      officeTypeId: input.officeTypeId,
      state,
      sample: 40,
      medianReceiptsCents: median,
    });
  }
  await turnRecordSwitches(db, testApp.deps.clock, { funding: true });
  return office;
}

const OFFICES = [
  {
    name: 'the President',
    office: { officeTypeId: 'us-president', kind: 'nation', level: 'federal', state: 'US' },
    scopes: { federal: CAMPAIGN.federal },
    read: 'federal',
  },
  {
    name: 'a state legislator',
    office: { officeTypeId: 'state-house', kind: 'state', level: 'state', state: 'WA' },
    scopes: { federal: CAMPAIGN.federal, WA: CAMPAIGN.state },
    read: 'WA',
  },
  {
    name: 'a Los Angeles council seat',
    office: { officeTypeId: 'city-council', kind: 'city', level: 'local', state: 'CA' },
    scopes: { federal: CAMPAIGN.federal, CA: CAMPAIGN.state, 'CA-LAC': CAMPAIGN.local },
    read: 'CA-LAC',
  },
  {
    name: 'an Austin council seat',
    office: { officeTypeId: 'city-council', kind: 'city', level: 'local', state: 'TX' },
    scopes: { federal: CAMPAIGN.federal, TX: CAMPAIGN.state, 'TX-AUS': CAMPAIGN.local },
    read: 'TX-AUS',
  },
] as const;

describe('the money scope of an office', () => {
  it.each(OFFICES)(
    'is one for every part of the page of $name',
    async ({ office, scopes, read }) => {
      const { id } = await officeWith({ ...office, scopes });
      const [detailAnswer, listAnswer] = await Promise.all([
        testApp.request.get(`/v1/offices/${id}`),
        testApp.request.get(`/v1/offices/${id}/candidates`),
      ]);
      const detail = OfficeDetailSchema.parse(await detailAnswer.json());
      const { items } = CandidacyViewPageSchema.parse(await listAnswer.json());
      const { cycle, raised } = Object.entries(scopes).find(([scope]) => scope === read)?.[1] ?? {
        cycle: null,
        raised: null,
      };
      expect({
        winPath: detail.winPath.money.holders.map((holder) => [
          holder.scope,
          holder.kinds?.totalReceiptsCents,
        ]),
        race: detail.raceOutside.candidates.map((candidate) => candidate.cycle),
        pointer: detail.candidates.map((candidate) => candidate.fundingPointer),
        holderPointer: detail.officeholders.map((holder) => holder.fundingPointer),
        listPointer: items.map((candidate) => candidate.fundingPointer),
        // The middle campaign of the group is worked out for the country or a state, never a city.
        benchmark: detail.winPath.money.benchmark?.medianReceiptsCents,
      }).toEqual({
        winPath: [[read, raised]],
        race: [cycle],
        pointer: [{ cycle }],
        holderPointer: [{ cycle }],
        listPointer: [{ cycle }],
        benchmark: officeBenchmarkScope(office) === 'federal' ? 1 : 2,
      });
    },
  );

  it('opens the period the campaign reported on, never the one the calendar is in', async () => {
    // The federal files turn to the next period on January 1, before anyone reports on it.
    const [president] = OFFICES;
    testApp.deps.clock.set(new Date('2026-12-31T17:00:00.000Z'));
    const { id } = await officeWith({ ...president.office, scopes: president.scopes });
    testApp.deps.clock.set(new Date('2027-01-02T17:00:00.000Z'));
    resetRecordContextCache();
    const answer = await testApp.request.get(`/v1/offices/${id}`);
    const detail = OfficeDetailSchema.parse(await answer.json());
    expect(detail.officeholders[0]?.fundingPointer).toEqual({ cycle: CAMPAIGN.federal.cycle });
    expect(detail.officeholders[0]?.trackRecord?.funding?.period?.cycle).toBe(
      CAMPAIGN.federal.cycle,
    );
  });
});
