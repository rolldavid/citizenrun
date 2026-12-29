import {
  offices,
  refreshOfficeOpeningOrder,
  refreshOfficeSearch,
  usageCounters,
} from '@citizenrun/db';
import type { OfficeRow } from '@citizenrun/db';
import {
  insertBookmark,
  insertDistrict,
  insertDistrictFallback,
  insertFollow,
  insertJurisdiction,
  insertElection,
  insertNextVote,
  insertOffice,
  insertOfficeholder,
  insertPerson,
  insertRateCounter,
  insertUser,
  makeOffice,
  setOfficeIssues,
  setUserDistricts,
  setUserIssues,
} from '@citizenrun/db/testing';
import {
  ERROR_CODES,
  ErrorEnvelopeSchema,
  impactForIssue,
  OfficeListPageSchema,
  roundHalfAwayFromZero,
} from '@citizenrun/shared';
import type { ErrorCode, OfficeListPage, OfficeSort } from '@citizenrun/shared';
import { eq, sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LAST_GOOD_KEEP_MS } from '../../lib/last-good.ts';
import {
  bruteForceOrder,
  insertRankedFixture,
  RANKED_SEED,
} from '../../services/explore/testing/ranked-fixture.ts';
import type { RankedFixture } from '../../services/explore/testing/ranked-fixture.ts';
import { signIn } from '../../testing/auth.ts';
import { degradedReadsOf } from '../../services/usage/degraded-reads.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import type { TestAuth, TestRequestOptions, TestResponse } from '../../testing/request.ts';

// E-EXP-01: TEST-api-EXP's cases for GET /v1/offices, on factory rows of the fixture
// states ZX, ZY and ZZ.
const NOW = new Date('2027-03-05T12:00:00.000Z');
// Pago Pago's date at NOW.
const TODAY = '2027-03-05';
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const EXPLORE_PER_MINUTE = 120;
const MINUTE_MS = 60_000;
const SORTS: readonly OfficeSort[] = [
  'opportunity',
  'overall',
  'impact',
  'ease',
  'pay',
  'pay_term',
  'pay_hourly',
  'deadline',
];
const BATCH = 1_000;

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp();
  testApp.deps.clock.set(NOW);
  // The fixture states besides ZZ, before the first request reads state_rules.
  await testApp.deps.db.execute(
    sql`insert into state_rules (state) values ('ZX'), ('ZY') on conflict do nothing`,
  );
});

afterEach(() => {
  vi.restoreAllMocks();
});

function plus(date: string, days: number): string {
  const at = new Date(`${date}T00:00:00.000Z`);
  return new Date(at.getTime() + days * 86_400_000).toISOString().slice(0, 10);
}

async function viewer(
  districtIds?: readonly string[],
): Promise<{ userId: string; auth: TestAuth }> {
  const user = await insertUser(testApp.deps.db);
  if (districtIds !== undefined) {
    await setUserDistricts(testApp.deps.db, user.id, districtIds);
  }
  // The session outlives the fixed clock.
  const expiresAt = new Date(NOW.getTime() + 90 * 86_400_000);
  return { userId: user.id, auth: await signIn(testApp.deps.db, user, 'bearer', { expiresAt }) };
}

function list(auth: TestAuth | null, query: Record<string, string> = {}): Promise<TestResponse> {
  const options: TestRequestOptions = { auth, query };
  return testApp.request.get('/v1/offices', options);
}

async function pageOf(auth: TestAuth, query: Record<string, string> = {}): Promise<OfficeListPage> {
  const response = await list(auth, query);
  const text = await response.text();
  expect(response.status, text).toBe(200);
  return OfficeListPageSchema.parse(JSON.parse(text));
}

function idsOf(page: OfficeListPage): string[] {
  return page.items.map((item) => item.id);
}

/** Every page of a query, following nextCursor. */
async function allPages(auth: TestAuth, query: Record<string, string>): Promise<string[][]> {
  const pages: string[][] = [];
  let cursor: string | null = null;
  do {
    const page: OfficeListPage = await pageOf(auth, {
      ...query,
      ...(cursor === null ? {} : { cursor }),
    });
    pages.push(idsOf(page));
    cursor = page.nextCursor;
  } while (cursor !== null);
  return pages;
}

async function expectEnvelope(
  response: TestResponse,
  code: ErrorCode,
  fields?: Record<string, string>,
): Promise<void> {
  expect(response.status).toBe(ERROR_CODES[code].status);
  expect(response.headers.get('x-request-id')).toMatch(UUID_PATTERN);
  expect(response.headers.get('cache-control')).toBe('no-store');
  const body: unknown = await response.json();
  expect(ErrorEnvelopeSchema.safeParse(body).success).toBe(true);
  expect(body).toMatchObject({ error: { code, message: ERROR_CODES[code].message } });
  if (fields !== undefined) {
    expect(body).toMatchObject({ error: { fields } });
  }
}

type Fixture = {
  id: string;
  ease: number | null;
  pay: number | null;
  payTerm: number | null;
  payHourly: number | null;
  deadline: string | null;
};

function fixtureOf(row: OfficeRow): Fixture {
  return {
    id: row.id,
    ease: row.ease === null ? null : Number(row.ease),
    // L-pay-rank: the pay sorts read the stored sort columns, never pay_annual_cents.
    pay: row.paySortCents,
    payTerm: row.termPayCents,
    payHourly: row.effectiveHourlyCents,
    deadline: row.nextFilingDeadline,
  };
}

function compareIds(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function compareNullsLast<T extends number | string>(
  a: T | null,
  b: T | null,
  direction: 'asc' | 'desc',
): number {
  if (a === b) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  const order = a < b ? -1 : 1;
  return direction === 'asc' ? order : -order;
}

/** The brute-force order of L-office-list step 5 while no office is scored. */
function expectedOrder(
  rows: readonly Fixture[],
  sort: OfficeSort,
  path: 'set' | 'ranked',
): string[] {
  const keyed = rows
    .filter((row) => !(sort === 'deadline' && path === 'ranked' && (row.deadline ?? '') < TODAY))
    .map((row) => {
      switch (sort) {
        case 'opportunity':
        case 'overall':
        case 'impact':
          return { id: row.id, key: null };
        case 'ease':
          return { id: row.id, key: row.ease };
        case 'pay':
          return { id: row.id, key: row.pay };
        case 'pay_term':
          return { id: row.id, key: row.payTerm };
        case 'pay_hourly':
          return { id: row.id, key: row.payHourly };
        case 'deadline':
          return {
            id: row.id,
            key: row.deadline !== null && row.deadline >= TODAY ? row.deadline : null,
          };
      }
    });
  const direction = sort === 'deadline' ? 'asc' : 'desc';
  return keyed
    .sort((a, b) => compareNullsLast(a.key, b.key, direction) || compareIds(a.id, b.id))
    .map((row) => row.id);
}

/** L-pay-rank's basis of a stored pay sort value: `up_to` where pay itself is not known. */
function basisOf(sortCents: number | null, payCents: number | null): 'annual' | 'up_to' | null {
  if (sortCents === null) {
    return null;
  }
  return payCents === null ? 'up_to' : 'annual';
}

/** Offices with mixed ease, pay and deadline values, ties included, in a new jurisdiction of `state`. */
async function sortFixture(state: string, count: number, seed: number): Promise<OfficeRow[]> {
  const jurisdiction = await insertJurisdiction(testApp.deps.db, { state });
  const eases = ['50', null, '50', '70', '12'];
  const pays = [500_000, 500_000, null, 300_000, 900_000, null];
  // The stored pay sort columns: an "up to" figure where pay is not known, ties included.
  const paySorts = [500_000, 500_000, 700_000, 300_000, 900_000, null];
  const termPays = [2_000_000, null, 1_400_000, 1_200_000, 2_000_000, null, 600_000];
  const hourlies = [2_404, 2_404, null, 1_442, 4_327];
  const deadlines = [
    plus(TODAY, 10),
    null,
    plus(TODAY, -2),
    plus(TODAY, 10),
    plus(TODAY, 40),
    TODAY,
  ];
  const rows: OfficeRow[] = [];
  for (let n = 0; n < count; n += 1) {
    const i = n + seed;
    rows.push(
      await insertOffice(testApp.deps.db, {
        jurisdictionId: jurisdiction.id,
        ease: eases[i % eases.length] ?? null,
        payAnnualCents: pays[i % pays.length] ?? null,
        paySortCents: paySorts[i % paySorts.length] ?? null,
        paySortBasis: basisOf(paySorts[i % paySorts.length] ?? null, pays[i % pays.length] ?? null),
        termPayCents: termPays[i % termPays.length] ?? null,
        effectiveHourlyCents: hourlies[i % hourlies.length] ?? null,
        nextFilingDeadline: deadlines[i % deadlines.length] ?? null,
      }),
    );
  }
  return rows;
}

describe('GET /v1/offices', () => {
  it('ok', async () => {
    const office = await insertOffice(testApp.deps.db);
    const { auth } = await viewer([office.districtId]);
    const page = await pageOf(auth);
    expect(idsOf(page)).toEqual([office.id]);
    expect(page.nextCursor).toBeNull();
    expect(page.total).toBe(1);
    expect(page.items[0]).toMatchObject({
      id: office.id,
      slug: office.slug,
      viewer: { bookmarked: false },
    });
  });

  it('rejects invalid input', async () => {
    const { auth } = await viewer();
    const invalid: Record<string, string>[] = [
      { limit: '0' },
      { limit: '51' },
      { scope: 'county' },
      { state: 'zz' },
      { district: 'not-a-uuid' },
      { jurisdiction: 'not-a-uuid' },
      { includeContained: 'yes' },
      { issue: 'not-an-issue' },
      { level: 'galactic' },
      { jurisdictionKind: 'empire' },
      { minPay: '-1' },
      { maxHours: '81' },
      { deadlineWithin: '0' },
      { deadlineWithin: '366' },
      { q: '   ' },
      { q: 'x'.repeat(101) },
      { sort: 'name' },
      { fitsDayJob: 'maybe' },
      { cursor: 'x'.repeat(513) },
    ];
    for (const query of invalid) {
      await expectEnvelope(await list(auth, query), 'invalid_request');
    }
  });

  it('envelope on every error', async () => {
    const { auth } = await viewer();
    await expectEnvelope(await list(auth, { limit: '0' }), 'invalid_request');
    await expectEnvelope(await list(auth, { cursor: 'x' }), 'invalid_cursor');
    await expectEnvelope(await list(null, { scope: 'mine' }), 'unauthenticated');
    await expectEnvelope(await list(auth, { state: 'QQ' }), 'invalid_request', {
      state: 'invalid_value',
    });
  });

  it('a session that is not valid, and a visitor without districts, are 401', async () => {
    await expectEnvelope(await list(null, { scope: 'mine' }), 'unauthenticated');
    await expectEnvelope(await list({ kind: 'bearer', token: 'A'.repeat(43) }), 'unauthenticated');
  });

  it('a visitor reads the public list (D-1088)', async () => {
    const office = await insertOffice(testApp.deps.db);
    const response = await list(null, { scope: 'nation' });
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    const page = OfficeListPageSchema.parse(await response.json());
    expect(page.items.map((item) => item.id)).toEqual([office.id]);
  });

  it('rate-limited', async () => {
    const { userId, auth } = await viewer();
    const windowStart = new Date(Math.floor(NOW.getTime() / MINUTE_MS) * MINUTE_MS);
    await insertRateCounter(testApp.deps.db, {
      key: `u:${userId}:explore:1m`,
      windowStart,
      count: EXPLORE_PER_MINUTE,
    });
    const response = await list(auth);
    await expectEnvelope(response, 'rate_limited');
    expect(response.headers.get('retry-after')).toBe('60');
  });

  it('pages with cursors', async () => {
    const district = await insertDistrict(testApp.deps.db);
    const ids: string[] = [];
    for (let n = 0; n < 25; n += 1) {
      ids.push((await insertOffice(testApp.deps.db, { districtId: district.id })).id);
    }
    const { auth } = await viewer([district.id]);
    const pages = await allPages(auth, { limit: '10' });
    expect(pages.map((page) => page.length)).toEqual([10, 10, 5]);
    expect(pages.flat()).toEqual([...ids].sort(compareIds));
  });

  it('the default scope is mine for a viewer with districts', async () => {
    const county = await insertDistrict(testApp.deps.db);
    const fallback = await insertDistrictFallback(testApp.deps.db, { viaDistrictId: county.id });
    const countyOffice = await insertOffice(testApp.deps.db, { districtId: county.id });
    const special = await insertOffice(testApp.deps.db, { districtId: fallback.districtId });
    await insertOffice(testApp.deps.db);
    const { auth } = await viewer([county.id, fallback.districtId]);
    const page = await pageOf(auth);
    expect(idsOf(page).sort()).toEqual([countyOffice.id, special.id].sort());
    expect(page.total).toBe(2);
    const approximate = page.items.find((item) => item.id === special.id);
    expect(approximate?.district.geometryQuality).toBe('county_approx');
  });

  it('the default scope is nation for a viewer without districts', async () => {
    const zx = await sortFixture('ZX', 2, 0);
    const zz = await sortFixture('ZZ', 2, 1);
    const expected = [...zx, ...zz].map((row) => row.id).sort(compareIds);
    const { auth } = await viewer();
    const page = await pageOf(auth);
    expect(idsOf(page)).toEqual(expected);
    expect(page.total).toBeNull();
    // A user whose location was not covered yet holds no districts either.
    const { auth: notCovered } = await viewer([]);
    expect(idsOf(await pageOf(notCovered))).toEqual(expected);
  });

  it('each filter', async () => {
    const { db } = testApp.deps;
    const types = await db.execute<{ id: string; level: string }>(
      sql`select id, level from office_types order by id`,
      'objects',
    );
    const typeA = types[0];
    const typeB = types.find((row) => row.level !== typeA?.level);
    if (typeA === undefined || typeB === undefined) {
      throw new Error('The reference office types have one level only.');
    }
    const [issue] = await db.execute<{ id: string }>(
      sql`select id from issues order by sort limit 1`,
      'objects',
    );
    if (issue === undefined) {
      throw new Error('No issue.');
    }
    const city = await insertJurisdiction(db, { kind: 'city' });

    type Case = {
      query: Record<string, string>;
      match: Parameters<typeof insertOffice>[1];
      other: Parameters<typeof insertOffice>[1];
      after?: (match: OfficeRow, other: OfficeRow) => Promise<void>;
    };
    const cases: Case[] = [
      {
        query: { issue: issue.id },
        match: {},
        other: {},
        after: async (match) => {
          await setOfficeIssues(db, match.id, [{ issueId: issue.id, relevance: 2 }]);
        },
      },
      {
        query: { level: typeA.level },
        match: { officeTypeId: typeA.id },
        other: { officeTypeId: typeB.id },
      },
      {
        query: { officeType: typeB.id },
        match: { officeTypeId: typeB.id },
        other: { officeTypeId: typeA.id },
      },
      { query: { jurisdictionKind: 'city' }, match: { jurisdictionId: city.id }, other: {} },
      {
        query: { minPay: '500000' },
        match: { payAnnualCents: 500_000 },
        other: { payAnnualCents: null },
      },
      {
        query: { minPay: '500000' },
        match: { payAnnualCents: 600_000 },
        other: { payAnnualCents: 499_999 },
      },
      { query: { fitsDayJob: 'true' }, match: { fitsDayJob: 'yes' }, other: { fitsDayJob: 'no' } },
      {
        query: { fitsDayJob: 'true' },
        match: { fitsDayJob: 'likely' },
        other: { fitsDayJob: null },
      },
      { query: { maxHours: '10' }, match: { hoursPerWeek: '10' }, other: { hoursPerWeek: null } },
      { query: { maxHours: '10' }, match: { hoursPerWeek: '4.5' }, other: { hoursPerWeek: '11' } },
      {
        query: { q: 'treasurer' },
        match: { title: 'Fixture County Treasurer' },
        other: { title: 'Fixture Coroner' },
        after: async (match, other) => {
          await refreshOfficeSearch(db, [match.id, other.id]);
        },
      },
    ];
    for (const entry of cases) {
      const match = await insertOffice(db, entry.match);
      const other = await insertOffice(db, entry.other);
      await entry.after?.(match, other);
      const { auth } = await viewer([match.districtId, other.districtId]);
      expect((await pageOf(auth)).total, JSON.stringify(entry.query)).toBe(2);
      const page = await pageOf(auth, entry.query);
      expect(idsOf(page), JSON.stringify(entry.query)).toEqual([match.id]);
      expect(page.total).toBe(1);
    }
    // fitsDayJob=false is no filter.
    const yes = await insertOffice(db, { fitsDayJob: 'yes' });
    const no = await insertOffice(db, { fitsDayJob: 'no' });
    const { auth } = await viewer([yes.districtId, no.districtId]);
    expect((await pageOf(auth, { fitsDayJob: 'false' })).total).toBe(2);
  });

  it('deadlineWithin=14 keeps an office 14 days away and drops one 15 days away', async () => {
    const { db } = testApp.deps;
    const losAngeles = await insertJurisdiction(db, { timezone: 'America/Los_Angeles' });
    const newYork = await insertJurisdiction(db, { timezone: 'America/New_York' });
    // 23:30 on 2027-03-05 in Los Angeles; Pago Pago's date is 2027-03-05 too.
    const laNow = new Date('2027-03-06T07:30:00.000Z');
    const fourteen = await insertOffice(db, {
      jurisdictionId: losAngeles.id,
      nextFilingDeadline: '2027-03-19',
    });
    const fifteen = await insertOffice(db, {
      jurisdictionId: losAngeles.id,
      nextFilingDeadline: '2027-03-20',
    });
    const stale = await insertOffice(db, {
      jurisdictionId: losAngeles.id,
      nextFilingDeadline: '2027-03-04',
    });
    // 14 days after New York's date at 02:00 New York time (2027-03-06), one day after Pago Pago's bound.
    const nyNow = new Date('2027-03-06T07:00:00.000Z');
    const newYorkOffice = await insertOffice(db, {
      jurisdictionId: newYork.id,
      nextFilingDeadline: '2027-03-20',
    });
    const { auth } = await viewer([
      fourteen.districtId,
      fifteen.districtId,
      stale.districtId,
      newYorkOffice.districtId,
    ]);

    testApp.deps.clock.set(laNow);
    const la = await pageOf(auth, { deadlineWithin: '14', sort: 'deadline' });
    expect(idsOf(la)).toContain(fourteen.id);
    expect(idsOf(la)).not.toContain(fifteen.id);
    expect(idsOf(la)).not.toContain(stale.id);
    expect(la.total).toBeNull();
    // A page of one refills past the dropped rows and reads each kept row once.
    const pages = await allPages(auth, { deadlineWithin: '14', limit: '1' });
    expect(pages.flat().sort()).toEqual([...idsOf(la)].sort());
    expect(pages.flat()).toHaveLength(new Set(pages.flat()).size);

    testApp.deps.clock.set(nyNow);
    const ny = await pageOf(auth, { deadlineWithin: '14' });
    expect(idsOf(ny)).toContain(newYorkOffice.id);
    expect(idsOf(ny)).not.toContain(fifteen.id);
    expect(ny.total).toBeNull();
  });

  it('each sort orders nulls last and breaks ties by id', async () => {
    const rows = await sortFixture('ZZ', 10, 0);
    const { auth } = await viewer([...new Set(rows.map((row) => row.districtId))]);
    for (const sort of SORTS) {
      const page = await pageOf(auth, { sort });
      expect(idsOf(page), sort).toEqual(expectedOrder(rows.map(fixtureOf), sort, 'set'));
    }
  });

  it('paging through a three-state fixture returns each office once and in order', async () => {
    const zx = await sortFixture('ZX', 4, 0);
    const zy = await sortFixture('ZY', 5, 2);
    const zz = await sortFixture('ZZ', 4, 3);
    // Neither a placeholder nor a retired office is read on the ranked path.
    const zyJurisdiction = zy[0]?.jurisdictionId ?? '';
    await insertOffice(testApp.deps.db, { jurisdictionId: zyJurisdiction, placeholder: true });
    await insertOffice(testApp.deps.db, {
      jurisdictionId: zyJurisdiction,
      retiredAt: new Date('2027-01-01T00:00:00.000Z'),
    });
    const { auth } = await viewer();
    for (const sort of SORTS) {
      const state = await allPages(auth, { sort, scope: 'state', state: 'ZY', limit: '3' });
      expect(state.flat(), `${sort} state`).toEqual(
        expectedOrder(zy.map(fixtureOf), sort, 'ranked'),
      );
      expect(state.slice(0, -1).every((page) => page.length === 3)).toBe(true);
      const nation = await allPages(auth, { sort, scope: 'nation', limit: '3' });
      expect(nation.flat(), `${sort} nation`).toEqual(
        expectedOrder([...zx, ...zy, ...zz].map(fixtureOf), sort, 'ranked'),
      );
    }
  });

  it('placeholders and retired offices never appear without a district or jurisdiction', async () => {
    const district = await insertDistrict(testApp.deps.db);
    const seat = await insertOffice(testApp.deps.db, { districtId: district.id });
    await insertOffice(testApp.deps.db, { districtId: district.id, placeholder: true });
    await insertOffice(testApp.deps.db, {
      districtId: district.id,
      retiredAt: new Date('2027-01-01T00:00:00.000Z'),
    });
    const { auth } = await viewer([district.id]);
    expect(idsOf(await pageOf(auth))).toEqual([seat.id]);
    expect(idsOf(await pageOf(auth, { scope: 'nation' }))).toEqual([seat.id]);
    expect(idsOf(await pageOf(auth, { scope: 'state', state: 'ZZ' }))).toEqual([seat.id]);
  });

  it('with one, placeholders come last', async () => {
    const jurisdiction = await insertJurisdiction(testApp.deps.db);
    const seats = [];
    const placeholders = [];
    for (let n = 0; n < 3; n += 1) {
      seats.push(
        await insertOffice(testApp.deps.db, {
          jurisdictionId: jurisdiction.id,
          payAnnualCents: (n + 1) * 100_000,
        }),
      );
      placeholders.push(
        await insertOffice(testApp.deps.db, {
          jurisdictionId: jurisdiction.id,
          placeholder: true,
          payAnnualCents: 900_000,
        }),
      );
    }
    await insertOffice(testApp.deps.db, {
      jurisdictionId: jurisdiction.id,
      retiredAt: new Date('2027-01-01T00:00:00.000Z'),
    });
    const { auth } = await viewer();
    for (const sort of ['pay', 'opportunity'] as const) {
      const expected = [
        ...expectedOrder(seats.map(fixtureOf), sort, 'set'),
        ...expectedOrder(placeholders.map(fixtureOf), sort, 'set'),
      ];
      const all = await pageOf(auth, { jurisdiction: jurisdiction.id, sort });
      expect(idsOf(all)).toEqual(expected);
      expect(all.total).toBe(6);
      // Pages of two cross the boundary between the last seat and the first placeholder.
      const pages = await allPages(auth, { jurisdiction: jurisdiction.id, sort, limit: '2' });
      expect(pages.flat()).toEqual(expected);
    }
  });

  it('district with includeContained', async () => {
    const county = await insertDistrict(testApp.deps.db);
    const fallback = await insertDistrictFallback(testApp.deps.db, { viaDistrictId: county.id });
    const countyOffice = await insertOffice(testApp.deps.db, { districtId: county.id });
    const special = await insertOffice(testApp.deps.db, { districtId: fallback.districtId });
    const { auth } = await viewer();
    const contained = await pageOf(auth, { district: county.id, includeContained: 'true' });
    expect(idsOf(contained).sort()).toEqual([countyOffice.id, special.id].sort());
    expect(idsOf(await pageOf(auth, { district: county.id }))).toHaveLength(2);
    const own = await pageOf(auth, { district: county.id, includeContained: 'false' });
    expect(idsOf(own)).toEqual([countyOffice.id]);
    expect(own.total).toBe(1);
  });

  it("the viewer's flags come from the same query", async () => {
    const one = await insertDistrict(testApp.deps.db);
    const many = await insertDistrict(testApp.deps.db);
    await insertOffice(testApp.deps.db, { districtId: one.id });
    const manyOffices = [];
    for (let n = 0; n < 20; n += 1) {
      manyOffices.push(await insertOffice(testApp.deps.db, { districtId: many.id }));
    }
    const { userId, auth } = await viewer([one.id]);
    const { auth: manyAuth, userId: manyUser } = await viewer([many.id]);
    const followed = manyOffices[3];
    const saved = manyOffices[7];
    if (followed === undefined || saved === undefined) {
      throw new Error('The fixture is short.');
    }
    await insertFollow(testApp.deps.db, { followerId: manyUser, targetId: followed.id });
    await insertBookmark(testApp.deps.db, { userId: manyUser, officeId: saved.id });
    expect(userId).not.toBe(manyUser);
    expect((await pageOf(auth)).items).toHaveLength(1);
    const forOne = testApp.statementCount();
    const page = await pageOf(manyAuth);
    expect(page.items).toHaveLength(20);
    expect(testApp.statementCount()).toBe(forOne);
    for (const item of page.items) {
      expect(item.viewer.following, item.id).toBe(item.id === followed.id);
      expect(item.viewer.bookmarked, item.id).toBe(item.id === saved.id);
    }
  });

  it('no query per item', async () => {
    const district = await insertDistrict(testApp.deps.db);
    for (let n = 0; n < 20; n += 1) {
      await insertOffice(testApp.deps.db, { districtId: district.id });
    }
    const { auth } = await viewer([district.id]);
    // The session's first request also marks it seen; measure the requests after it.
    await pageOf(auth, { limit: '1' });
    await pageOf(auth, { limit: '1' });
    const forOne = testApp.statementCount();
    await pageOf(auth, { limit: '20' });
    expect(testApp.statementCount()).toBe(forOne);
  });

  it('6,000 offices in one jurisdiction answer 422 area_too_large', async () => {
    const { db } = testApp.deps;
    const jurisdiction = await insertJurisdiction(db);
    const district = await insertDistrict(db, { jurisdictionId: jurisdiction.id });
    const [type] = await db.execute<{ id: string }>(
      sql`select id from office_types order by id limit 1`,
      'objects',
    );
    if (type === undefined) {
      throw new Error('No office type.');
    }
    for (let start = 0; start < 6_000; start += BATCH) {
      await db.insert(offices).values(
        Array.from({ length: BATCH }, () =>
          makeOffice({
            officeTypeId: type.id,
            jurisdictionId: jurisdiction.id,
            districtId: district.id,
            state: 'ZZ',
          }),
        ),
      );
    }
    const { auth } = await viewer([district.id]);
    await expectEnvelope(await list(auth, { jurisdiction: jurisdiction.id }), 'area_too_large');
    await expectEnvelope(await list(auth, { district: district.id }), 'area_too_large');
    await expectEnvelope(await list(auth), 'area_too_large');
  });

  it('total', async () => {
    const district = await insertDistrict(testApp.deps.db);
    for (let n = 0; n < 7; n += 1) {
      await insertOffice(testApp.deps.db, {
        districtId: district.id,
        payAnnualCents: n * 100_000,
        nextFilingDeadline: plus(TODAY, n + 1),
      });
    }
    const { auth } = await viewer([district.id]);
    const mine = await pageOf(auth, { limit: '2' });
    expect(mine.total).toBe(7);
    expect((await pageOf(auth, { limit: '2', minPay: '300000' })).total).toBe(4);
    expect((await pageOf(auth, { district: district.id, limit: '3' })).total).toBe(7);
    expect((await pageOf(auth, { district: district.id, minPay: '600000' })).total).toBe(1);
    expect((await pageOf(auth, { cursor: mine.nextCursor ?? '', limit: '2' })).total).toBeNull();
    expect((await pageOf(auth, { deadlineWithin: '30' })).total).toBeNull();
    expect((await pageOf(auth, { scope: 'state', state: 'ZZ' })).total).toBeNull();
    expect((await pageOf(auth, { scope: 'nation' })).total).toBeNull();
    // No match on the set path counts 0.
    expect(await pageOf(auth, { minPay: '90000000' })).toEqual({
      items: [],
      nextCursor: null,
      total: 0,
    });
  });

  it('scope state without a state uses the viewer state', async () => {
    const zy = await sortFixture('ZY', 3, 0);
    const zx = await sortFixture('ZX', 2, 0);
    const zyDistricts = [...new Set(zy.map((row) => row.districtId))];
    const { auth } = await viewer([...zyDistricts.slice(0, 2), zx[0]?.districtId ?? '']);
    const page = await pageOf(auth, { scope: 'state' });
    expect(idsOf(page)).toEqual(expectedOrder(zy.map(fixtureOf), 'opportunity', 'ranked'));
    expect(page.total).toBeNull();
  });

  it('scope state answers 400 for a viewer with no districts', async () => {
    const { auth } = await viewer();
    await expectEnvelope(await list(auth, { scope: 'state' }), 'invalid_request', {
      state: 'required',
    });
  });

  it('an unknown state answers 400', async () => {
    const { auth } = await viewer();
    await expectEnvelope(await list(auth, { state: 'QQ' }), 'invalid_request', {
      state: 'invalid_value',
    });
    await expectEnvelope(await list(auth, { scope: 'nation', state: 'QQ' }), 'invalid_request', {
      state: 'invalid_value',
    });
  });

  it("a malformed cursor and another sort's cursor answer 400 invalid_cursor", async () => {
    const district = await insertDistrict(testApp.deps.db);
    for (let n = 0; n < 3; n += 1) {
      await insertOffice(testApp.deps.db, {
        districtId: district.id,
        payAnnualCents: n,
        paySortCents: n,
        paySortBasis: 'annual',
      });
    }
    const { auth } = await viewer([district.id]);
    const first = await pageOf(auth, { sort: 'pay', limit: '1' });
    const cursor = first.nextCursor ?? '';
    expect(cursor).not.toBe('');
    expect((await pageOf(auth, { sort: 'pay', limit: '1', cursor })).items).toHaveLength(1);
    await expectEnvelope(await list(auth, { sort: 'ease', cursor }), 'invalid_cursor');
    await expectEnvelope(await list(auth, { cursor }), 'invalid_cursor');
    await expectEnvelope(await list(auth, { sort: 'pay', cursor: `${cursor}!` }), 'invalid_cursor');
    const tampered = Buffer.from(
      JSON.stringify({ v: 1, s: 'pay', k: 1, id: 'x', p: false }),
    ).toString('base64url');
    await expectEnvelope(await list(auth, { sort: 'pay', cursor: tampered }), 'invalid_cursor');
  });

  it('a hand-made cursor whose key the sort cannot compare answers 400 invalid_cursor', async () => {
    const district = await insertDistrict(testApp.deps.db);
    await insertOffice(testApp.deps.db, { districtId: district.id, payAnnualCents: 1 });
    const { auth } = await viewer([district.id]);
    const id = '01890a5d-ac96-7b3e-9c1d-1f2e3d4c5b6a';
    const made = (s: string, k: unknown): string =>
      Buffer.from(JSON.stringify({ v: 1, s, k, id, p: false })).toString('base64url');
    const cases: readonly (readonly [string, unknown])[] = [
      ['pay', '2027-03-19'],
      ['pay', 1.5],
      ['deadline', 500],
      ['deadline', '2027-02-30'],
    ];
    for (const [sort, key] of cases) {
      await expectEnvelope(await list(auth, { sort, cursor: made(sort, key) }), 'invalid_cursor');
    }
  });
});

// E-EXP-01's cases on scored offices: the ranked fixture of the bound scan's tests.
describe(`GET /v1/offices on scored offices (seed ${String(RANKED_SEED)})`, () => {
  const RANKED: readonly (readonly ['opportunity' | 'overall' | 'impact', 'state' | 'nation'])[] = [
    ['opportunity', 'state'],
    ['impact', 'state'],
    ['overall', 'state'],
    ['opportunity', 'nation'],
    ['impact', 'nation'],
    ['overall', 'nation'],
  ];

  async function authOf(user: { id: string }): Promise<TestAuth> {
    const expiresAt = new Date(NOW.getTime() + 90 * 86_400_000);
    return signIn(testApp.deps.db, user, 'bearer', { expiresAt });
  }

  async function everyState(): Promise<string[]> {
    const rows = await testApp.deps.db.execute<{ state: string }>(
      sql`select state::text as state from state_rules order by state`,
      'objects',
    );
    return rows.map((row) => row.state);
  }

  function scopeQuery(scope: 'state' | 'nation'): Record<string, string> {
    return scope === 'state' ? { scope: 'state', state: 'ZY' } : { scope: 'nation' };
  }

  async function statesOf(scope: 'state' | 'nation'): Promise<string[]> {
    return scope === 'state' ? ['ZY'] : everyState();
  }

  /** Every page of a query's ids, following nextCursor. */
  async function allIds(auth: TestAuth, query: Record<string, string>): Promise<string[]> {
    return (await allPages(auth, query)).flat();
  }

  /** ZY's offices a ranked list may show, ordered by a stored column desc nulls last, then id (PB-12). */
  async function storedOrder(
    column:
      | 'rank_base'
      | 'overall_base'
      | 'spt'
      | 'pay_sort_cents'
      | 'term_pay_cents'
      | 'effective_hourly_cents',
  ): Promise<string[]> {
    const key =
      column === 'spt'
        ? sql`(o.scale * o.pivot * o.term_factor)`
        : sql`o.${sql.identifier(column)}`;
    const rows = await testApp.deps.db.execute<{ id: string }>(
      sql`select o.id from offices o
          where o.state = 'ZY' and o.retired_at is null and not o.placeholder
          order by ${key} desc nulls last, o.id`,
      'objects',
    );
    return rows.map((row) => row.id);
  }

  let fixture: RankedFixture;

  beforeEach(async () => {
    fixture = await insertRankedFixture(testApp.deps.db);
  });

  it('the ranked list equals the brute-force order', async () => {
    const auth = await authOf(fixture.viewer);
    for (const [sort, scope] of RANKED) {
      const label = `${sort} ${scope}`;
      const page = await pageOf(auth, { sort, ...scopeQuery(scope) });
      const expected = await bruteForceOrder(testApp.deps.db, {
        sort,
        viewerId: fixture.viewer.id,
        states: await statesOf(scope),
      });
      expect(idsOf(page), label).toEqual(expected.slice(0, 20).map((row) => row.id));
      expect(page.nextCursor, label).not.toBeNull();
      for (const [index, item] of page.items.entries()) {
        expect(item.impactMode, label).toBe('personal');
        const key = expected[index]?.key ?? null;
        expect(item[sort], label).toBe(key === null ? null : roundHalfAwayFromZero(key));
      }
    }
  });

  it('placeholders and retired offices never appear in a ranked list', async () => {
    const hidden = new Set(fixture.offices.filter((office) => office.hidden).map((o) => o.id));
    expect(hidden.size).toBe(6);
    const withIssues = await authOf(fixture.viewer);
    const { auth: withoutIssues } = await viewer();
    for (const auth of [withIssues, withoutIssues]) {
      for (const [sort, scope] of RANKED) {
        const page = await pageOf(auth, { sort, ...scopeQuery(scope) });
        expect(page.items, `${sort} ${scope}`).toHaveLength(20);
        expect(
          idsOf(page).some((id) => hidden.has(id)),
          `${sort} ${scope}`,
        ).toBe(false);
      }
    }
  });

  it('a viewer without issues is ordered by rank base', async () => {
    const { auth } = await viewer();
    const opportunity = await allIds(auth, {
      sort: 'opportunity',
      limit: '9',
      ...scopeQuery('state'),
    });
    expect(opportunity).toEqual(await storedOrder('rank_base'));
    const impact = await allIds(auth, { sort: 'impact', limit: '9', ...scopeQuery('state') });
    expect(impact).toEqual(await storedOrder('spt'));
    // The combined rank of a viewer with no issues is ordered by overall_base, as PB-12 orders Opportunity.
    const overall = await allIds(auth, { sort: 'overall', limit: '9', ...scopeQuery('state') });
    expect(overall).toEqual(await storedOrder('overall_base'));
    const page = await pageOf(auth, { sort: 'opportunity', ...scopeQuery('nation') });
    expect(page.items.every((item) => item.impactMode === 'single_issue')).toBe(true);
    // minImpact reads the single-issue Impact: the office's strongest issue at a = 0.9.
    const strongest = (relevance: ReadonlyMap<string, 1 | 2 | 3>): 0 | 1 | 2 | 3 =>
      Math.max(0, ...relevance.values()) as 0 | 1 | 2 | 3;
    const passing = new Set(
      fixture.offices
        .filter((office) => office.state === 'ZY' && !office.hidden)
        .filter((office) => {
          const value = impactForIssue(
            strongest(office.relevance),
            office.scale,
            office.pivot,
            office.termFactor,
          );
          return value !== null && value >= 30;
        })
        .map((office) => office.id),
    );
    expect(passing.size).toBeGreaterThan(0);
    const filtered = await allIds(auth, {
      sort: 'opportunity',
      minImpact: '30',
      limit: '9',
      ...scopeQuery('state'),
    });
    expect(filtered).toEqual((await storedOrder('rank_base')).filter((id) => passing.has(id)));
  });

  it('the pay sorts order by their stored columns, an up-to figure where pay is not known', async () => {
    const auth = await authOf(fixture.viewer);
    const sorts = [
      ['pay', 'pay_sort_cents'],
      ['pay_term', 'term_pay_cents'],
      ['pay_hourly', 'effective_hourly_cents'],
    ] as const;
    for (const [sort, column] of sorts) {
      const ids = await allIds(auth, { sort, limit: '17', ...scopeQuery('state') });
      expect(ids, sort).toEqual(await storedOrder(column));
    }
    // An office with only a statutory maximum sorts by it and says so.
    const page = await pageOf(auth, { sort: 'pay', limit: '50', ...scopeQuery('nation') });
    const upTo = page.items.filter((item) => item.paySort.basis === 'up_to');
    expect(upTo.length).toBeGreaterThan(0);
    for (const item of upTo) {
      expect(item.payAnnualCents, item.id).toBeNull();
      expect(item.paySort.cents, item.id).not.toBeNull();
    }
    // minPay keeps reading pay_annual_cents: an "up to" figure never matches it.
    const paid = await allIds(auth, {
      sort: 'pay',
      minPay: '1',
      limit: '50',
      ...scopeQuery('state'),
    });
    const byId = new Map(fixture.offices.map((office) => [office.id, office]));
    expect(paid.length).toBeGreaterThan(0);
    for (const id of paid) {
      expect(byId.get(id)?.payAnnualCents ?? 0, id).toBeGreaterThanOrEqual(1);
      expect(byId.get(id)?.paySortBasis, id).toBe('annual');
    }
  });

  it('overall is Opportunity times both stored factors, rounded', async () => {
    const auth = await authOf(fixture.viewer);
    const page = await pageOf(auth, { sort: 'overall', ...scopeQuery('nation') });
    const byId = new Map(fixture.offices.map((office) => [office.id, office]));
    const expected = await bruteForceOrder(testApp.deps.db, {
      sort: 'overall',
      viewerId: fixture.viewer.id,
      states: await statesOf('nation'),
    });
    for (const [index, item] of page.items.entries()) {
      const office = byId.get(item.id);
      expect(office, item.id).toBeDefined();
      const key = expected[index]?.key ?? null;
      expect(item.overall, item.id).toBe(key === null ? null : roundHalfAwayFromZero(key));
      expect(item.overall === null, item.id).toBe(item.opportunity === null);
    }
  });

  it('the ranked path has no total', async () => {
    const auth = await authOf(fixture.viewer);
    for (const [sort, scope] of RANKED) {
      expect(
        (await pageOf(auth, { sort, ...scopeQuery(scope) })).total,
        `${sort} ${scope}`,
      ).toBeNull();
    }
  });

  it('Impact and Opportunity are whole numbers', async () => {
    const withIssues = await authOf(fixture.viewer);
    const { auth: withoutIssues } = await viewer();
    let seen = 0;
    for (const auth of [withIssues, withoutIssues]) {
      for (const [sort, scope] of RANKED) {
        for (const item of (await pageOf(auth, { sort, ...scopeQuery(scope) })).items) {
          for (const value of [item.impact, item.opportunity]) {
            if (value !== null) {
              expect(Number.isInteger(value)).toBe(true);
              seen += 1;
            }
          }
        }
      }
    }
    expect(seen).toBeGreaterThan(0);
  });

  it('a cursor from another sort is refused on the ranked path', async () => {
    const auth = await authOf(fixture.viewer);
    const first = await pageOf(auth, { sort: 'opportunity', ...scopeQuery('nation') });
    const cursor = first.nextCursor ?? '';
    expect(cursor).not.toBe('');
    const next = await pageOf(auth, { sort: 'opportunity', cursor, ...scopeQuery('nation') });
    expect(idsOf(next).some((id) => idsOf(first).includes(id))).toBe(false);
    await expectEnvelope(
      await list(auth, { sort: 'impact', cursor, ...scopeQuery('nation') }),
      'invalid_cursor',
    );
    await expectEnvelope(
      await list(auth, { sort: 'opportunity', cursor: `${cursor}!`, ...scopeQuery('nation') }),
      'invalid_cursor',
    );
  });
});

describe('GET /v1/offices score filters', () => {
  it('minImpact and minEase never match a null', async () => {
    const { db } = testApp.deps;
    const district = await insertDistrict(db);
    const scored = await insertOffice(db, {
      districtId: district.id,
      scale: '0.8',
      pivot: '1',
      termFactor: '1',
      ease: '40',
      rankBase: '0.32',
    });
    const unscored = await insertOffice(db, { districtId: district.id });
    const { userId, auth } = await viewer([district.id]);
    const [issue] = await db.execute<{ id: string }>(
      sql`select id from issues order by sort limit 1`,
      'objects',
    );
    for (const withIssues of [false, true]) {
      if (withIssues) {
        await setUserIssues(db, userId, [{ issueId: issue?.id ?? '', starred: true }]);
      }
      const label = withIssues ? 'personal' : 'single issue';
      const all = idsOf(await pageOf(auth));
      expect(all.sort(), label).toEqual([scored.id, unscored.id].sort());
      // The scored office has no issue row: its Impact is 0, which minImpact=0 keeps.
      expect(idsOf(await pageOf(auth, { minImpact: '0' })), label).toEqual([scored.id]);
      expect(idsOf(await pageOf(auth, { minEase: '0' })), label).toEqual([scored.id]);
      expect(idsOf(await pageOf(auth, { minEase: '41' })), label).toEqual([]);
      expect(idsOf(await pageOf(auth, { minImpact: '1' })), label).toEqual([]);
    }
  });

  it('the set path counts with score filters', async () => {
    const { db } = testApp.deps;
    const district = await insertDistrict(db);
    const eases = ['10', '50', '50', '90', null];
    for (const ease of eases) {
      await insertOffice(db, { districtId: district.id, ease });
    }
    const { auth } = await viewer([district.id]);
    expect((await pageOf(auth, { scope: 'mine', limit: '1' })).total).toBe(5);
    const filtered = await pageOf(auth, { scope: 'mine', minEase: '50', limit: '1' });
    expect(filtered.total).toBe(3);
    expect(filtered.items).toHaveLength(1);
    expect((await pageOf(auth, { scope: 'mine', minEase: '91' })).total).toBe(0);
  });
});

describe('GET /v1/offices openSeat', () => {
  it('keeps the offices whose seat a source says is vacant, in a list and a search', async () => {
    const { db } = testApp.deps;
    const district = await insertDistrict(db);
    const office = (title: string, more: Parameters<typeof insertOffice>[1] = {}) =>
      insertOffice(db, { districtId: district.id, title, ...more });
    /** Someone left the office in the term the last vote filled. */
    const fellEmpty = async (officeId: string) => {
      await insertElection(db, { officeId, electionDate: '2024-11-05' });
      await insertOfficeholder(db, { officeId, until: '2025-12-01' });
    };
    const vacant = await office('Fixture Harbor Seat 1', { bodySize: 5, vacantSeatsUpNext: 1 });
    await fellEmpty(vacant.id);
    const limited = await office('Fixture Harbor Seat 2');
    const termEnd = '2030-12-31';
    await insertOfficeholder(db, { officeId: limited.id, termLimited: true, termEnd });
    const leaving = await office('Fixture Harbor Seat 3');
    await insertOfficeholder(db, { officeId: leaving.id, notRunning: true, termEnd });
    const stays = await office('Fixture Harbor Seat 4');
    await insertOfficeholder(db, {
      officeId: stays.id,
      termLimited: false,
      notRunning: false,
      termEnd,
    });
    const unknown = await office('Fixture Harbor Seat 5');
    // The other two are likely open: a count of our own, and a name missing from a list.
    const open = [vacant.id];
    const { auth } = await viewer([district.id]);

    const all = await pageOf(auth);
    expect(idsOf(all).sort()).toEqual(
      [vacant.id, limited.id, leaving.id, stays.id, unknown.id].sort(),
    );
    expect(new Map(all.items.map((item) => [item.id, item.openSeat]))).toEqual(
      new Map([
        [vacant.id, 'vacant'],
        [limited.id, 'term_limited'],
        [leaving.id, 'not_running'],
        [stays.id, null],
        [unknown.id, null],
      ]),
    );
    const queries: Record<string, string>[] = [
      {},
      { scope: 'mine' },
      { q: 'harbor' },
      { district: district.id },
      ...SORTS.map((sort) => ({ sort })),
    ];
    for (const query of queries) {
      const page = await pageOf(auth, { ...query, openSeat: 'true' });
      expect(idsOf(page).sort(), JSON.stringify(query)).toEqual(open);
      expect(page.items.every((item) => item.openSeat === 'vacant')).toBe(true);
    }
    // Typed words keep to the open seats that hold them, for a viewer with issues of their own too.
    const [issue] = await db.execute<{ id: string }>(
      sql`select id from issues order by sort limit 1`,
      'objects',
    );
    const personal = await viewer([district.id]);
    await setUserIssues(db, personal.userId, [{ issueId: issue?.id ?? '', starred: true }]);
    // False asks for nothing: it never means the seats that are not open.
    expect(idsOf(await pageOf(auth, { openSeat: 'false' }))).toHaveLength(5);
    expect((await pageOf(auth, { scope: 'mine', openSeat: 'true' })).total).toBe(1);
    const posted = await testApp.request.post('/v1/offices/query', {
      auth,
      body: { openSeat: true },
    });
    expect(idsOf(OfficeListPageSchema.parse(await posted.json())).sort()).toEqual(open);

    const lighthouse = await office('Fixture Lighthouse', { bodySize: 5, vacantSeatsUpNext: 1 });
    await fellEmpty(lighthouse.id);
    // The nation's list by deadline holds only offices with one to come.
    await db.update(offices).set({ nextFilingDeadline: '2099-01-15' });
    for (const reader of [auth, personal.auth]) {
      for (const sort of SORTS) {
        const found = async (q: string): Promise<string[]> =>
          idsOf(await pageOf(reader, { q, scope: 'nation', openSeat: 'true', sort })).sort();
        expect(await found('lighthouse'), sort).toEqual([lighthouse.id]);
        expect(await found('harbor'), sort).toEqual(open);
      }
    }
  });
});

describe('GET /v1/offices while the database is busy', () => {
  function databaseBusy(): void {
    const failure = Object.assign(new Error('the database gave no answer'), { code: '57014' });
    vi.spyOn(testApp.deps.db, 'execute').mockRejectedValue(failure);
  }

  it('a visitor gets the last first page of the same list, for an hour', async () => {
    await insertOffice(testApp.deps.db, { nextFilingDeadline: plus(TODAY, 30) });
    const query = { sort: 'deadline', limit: '5' };
    const first = await list(null, query);
    expect(first.status).toBe(200);
    const shown: unknown = await first.json();
    databaseBusy();
    testApp.fakes.clock.advance(LAST_GOOD_KEEP_MS);
    // The same list, whatever the order of its parameters.
    const again = await list(null, { limit: '5', sort: 'deadline' });
    expect(again.status).toBe(200);
    expect(await again.json()).toEqual(shown);
    // Another list was never read.
    expect((await list(null, { sort: 'pay', limit: '5' })).status).toBe(503);
    testApp.fakes.clock.advance(1);
    expect((await list(null, query)).status).toBe(503);
  });

  it('a list given again is counted for the alert', async () => {
    const { deps } = testApp;
    await insertOffice(deps.db, { nextFilingDeadline: plus(TODAY, 30) });
    const query = { sort: 'deadline', limit: '5' };
    await list(null, query);
    databaseBusy();
    expect((await list(null, query)).status).toBe(200);
    await degradedReadsOf(deps).settled();
    vi.restoreAllMocks();
    // The busy database did not take the count: it goes with the next minute's.
    testApp.fakes.clock.advance(60_000);
    degradedReadsOf(deps).note('last_good', deps.clock.now());
    await degradedReadsOf(deps).settled();
    const rows = await deps.db
      .select({ count: usageCounters.count })
      .from(usageCounters)
      .where(eq(usageCounters.name, 'read.last_good.day'));
    expect(rows).toEqual([{ count: 2 }]);
  });

  it('the kept list names no holder, so a person removed since is not shown', async () => {
    const office = await insertOffice(testApp.deps.db, {
      seats: 1,
      nextFilingDeadline: plus(TODAY, 30),
    });
    const person = await insertPerson(testApp.deps.db, { name: 'Fixture Holder' });
    await insertOfficeholder(testApp.deps.db, { personId: person.id, officeId: office.id });
    const query = { sort: 'deadline', limit: '5' };
    expect(await (await list(null, query)).text()).toContain('Fixture Holder');
    databaseBusy();
    const again = await (await list(null, query)).json<OfficeListPage>();
    expect(again.items.map((item) => [item.id, item.featuredOfficeholder])).toEqual([
      [office.id, null],
    ]);
    expect(JSON.stringify(again)).not.toContain('Fixture Holder');
  });

  it('a search and a signed-in reader are never answered from what was kept', async () => {
    await insertOffice(testApp.deps.db, { nextFilingDeadline: plus(TODAY, 30) });
    const { auth } = await viewer();
    const query = { sort: 'deadline', limit: '5' };
    expect((await list(null, query)).status).toBe(200);
    expect((await list(auth, query)).status).toBe(200);
    expect((await list(null, { q: 'council' })).status).toBe(200);
    databaseBusy();
    expect((await list(auth, query)).status).toBe(503);
    expect((await list(null, { q: 'council' })).status).toBe(503);
  });
});

describe('GET /v1/offices voteWithin', () => {
  it('leaves out an office whose stored vote a load has withdrawn, moved or left without a source', async () => {
    const { db } = testApp.deps;
    const seat = async () => {
      const { id } = await insertOffice(db);
      const vote = await insertNextVote(db, { officeId: id, voteOn: plus(TODAY, 10) });
      return { id, electionId: vote.id };
    };
    const kept = await seat();
    const withdrawn = await seat();
    const moved = await seat();
    const noProof = await seat();
    await db.execute(
      sql`update elections set retired_at = now() where id = ${withdrawn.electionId}::uuid`,
    );
    await db.execute(
      sql`update elections set election_date = ${plus(TODAY, 300)}::date where id = ${moved.electionId}::uuid`,
    );
    await db.execute(
      sql`update elections set field_meta = '{}'::jsonb where id = ${noProof.electionId}::uuid`,
    );
    const { auth } = await viewer();
    const page = await pageOf(auth, { voteWithin: '30', scope: 'nation' });
    expect(idsOf(page)).toEqual([kept.id]);
    expect(page.items[0]?.nextVote?.electionDate).toBe(plus(TODAY, 10));
  });

  it('keeps the offices that vote today or within the days, on their own day, in a list and a search', async () => {
    const { db } = testApp.deps;
    const guam = await insertJurisdiction(db, { state: 'ZZ', timezone: 'Pacific/Guam' });
    const samoa = await insertJurisdiction(db, { state: 'ZZ', timezone: 'Pacific/Pago_Pago' });
    // It is 5 March in Pago Pago and already 6 March in Guam.
    testApp.deps.clock.set(new Date('2027-03-05T20:00:00.000Z'));
    const district = await insertDistrict(db);
    let n = 0;
    const office = async (
      voteOn: string | null,
      more: Parameters<typeof insertOffice>[1] = {},
    ): Promise<string> => {
      n += 1;
      const { id } = await insertOffice(db, {
        districtId: district.id,
        title: `Fixture Harbor Seat ${String(n)}`,
        ...more,
      });
      if (voteOn !== null) {
        await insertNextVote(db, { officeId: id, voteOn });
      }
      return id;
    };
    const today = await office(TODAY);
    const inTen = await office(plus(TODAY, 10));
    const last = await office(plus(TODAY, 30));
    const later = await office(plus(TODAY, 31));
    const passed = await office(plus(TODAY, -1));
    const none = await office(null);
    // The same two days as today and the day after the last one, where it is already tomorrow.
    const guamPassed = await office(TODAY, { jurisdictionId: guam.id });
    const guamLast = await office(plus(TODAY, 31), { jurisdictionId: guam.id });
    const samoaToday = await office(TODAY, { jurisdictionId: samoa.id });
    const samoaLater = await office(plus(TODAY, 31), { jurisdictionId: samoa.id });
    const retired = await office(plus(TODAY, 10), { retiredAt: NOW });
    const within = [today, inTen, last, guamLast, samoaToday].sort();
    const { userId, auth } = await viewer([district.id]);

    const all = idsOf(await pageOf(auth, { limit: '50' }));
    expect(all.sort()).toEqual([...within, later, passed, none, guamPassed, samoaLater].sort());
    expect(all).not.toContain(retired);
    const queries: Record<string, string>[] = [
      {},
      { scope: 'mine' },
      { scope: 'nation' },
      { q: 'harbor' },
      { q: 'harbor', scope: 'nation' },
      { district: district.id },
      ...SORTS.filter((sort) => sort !== 'deadline').map((sort) => ({ sort })),
      ...SORTS.filter((sort) => sort !== 'deadline').map((sort) => ({ sort, scope: 'nation' })),
    ];
    const [issue] = await db.execute<{ id: string }>(
      sql`select id from issues order by sort limit 1`,
      'objects',
    );
    for (const withIssues of [false, true]) {
      if (withIssues) {
        await setUserIssues(db, userId, [{ issueId: issue?.id ?? '', starred: true }]);
      }
      for (const query of queries) {
        const page = await pageOf(auth, { ...query, voteWithin: '30' });
        expect(idsOf(page).sort(), `${JSON.stringify(query)} ${String(withIssues)}`).toEqual(
          within,
        );
      }
    }
    expect((await pageOf(auth, { scope: 'mine', voteWithin: '30' })).total).toBe(5);
    expect(
      (await pageOf(auth, { scope: 'mine', voteWithin: '31' })).items.map((item) => item.id),
    ).toContain(later);
    const posted = await testApp.request.post('/v1/offices/query', {
      auth,
      body: { voteWithin: 30 },
    });
    expect(idsOf(OfficeListPageSchema.parse(await posted.json())).sort()).toEqual(within);
    // The next day, before a scoring run has written another one, no passed vote matches.
    testApp.deps.clock.set(new Date('2027-03-06T20:00:00.000Z'));
    const nextDay = idsOf(await pageOf(auth, { voteWithin: '30' }));
    expect(nextDay.sort()).toEqual([inTen, last, later, guamLast, samoaLater].sort());
    await expectEnvelope(await list(auth, { voteWithin: '0' }), 'invalid_request', {
      voteWithin: 'out_of_range',
    });
  });

  it('says the next vote of an office: a race whose day is known, and whether it is only expected', async () => {
    const { db } = testApp.deps;
    const district = await insertDistrict(db);
    const meta = (more: object = {}) => ({
      election_date: {
        source_url: 'https://example.gov/calendar',
        quote: null,
        confidence: 'low',
        checked_at: '2027-01-04T00:00:00.000Z',
        ...more,
      },
    });
    const office = async (
      ...votes: {
        on: string;
        kind: 'primary' | 'general' | 'retention';
        meta?: Record<string, unknown>;
      }[]
    ): Promise<string> => {
      const { id } = await insertOffice(db, { districtId: district.id });
      for (const { on, kind, meta: fieldMeta = meta() } of votes) {
        await insertElection(db, { officeId: id, electionDate: on, kind, fieldMeta });
      }
      return id;
    };
    const derived = meta({ derived: { rule: 'result_cycle', inputs: ['a'] } });
    const dated = await office(
      { on: '2027-03-01', kind: 'primary' },
      { on: '2027-04-06', kind: 'retention' },
      { on: '2027-05-04', kind: 'primary', meta: {} },
      { on: '2027-06-01', kind: 'primary' },
      { on: '2027-11-02', kind: 'general' },
    );
    const guess = await office({ on: '2027-06-08', kind: 'general', meta: derived });
    const kept = await office({ on: '2027-06-08', kind: 'retention' });
    const { auth } = await viewer([district.id]);
    const page = await pageOf(auth);
    expect(new Map(page.items.map((item) => [item.id, item.nextVote]))).toEqual(
      new Map([
        [dated, { electionDate: '2027-06-01', kind: 'primary', expected: false }],
        [guess, { electionDate: '2027-06-08', kind: 'general', expected: true }],
        [kept, null],
      ]),
    );
  });
});

describe('the opening order (L-office-list)', () => {
  type Listed = { id: string; state: string; officeTypeId: string };

  /** Seventy offices in fifteen states, the strongest of them the judges of one; by Opportunity. */
  async function insertNation(): Promise<Listed[]> {
    const { db } = testApp.deps;
    const states = (
      await db.execute<{ state: string }>(
        sql`select state::text as state from state_rules order by state limit 15`,
        'objects',
      )
    ).map((row) => row.state);
    const types = ['mayor', 'city-council', 'sheriff', 'school-board', 'county-clerk', 'township-board', 'county-treasurer', 'county-assessor', 'state-house', 'state-senate', 'county-commission']; // prettier-ignore
    const rows: Listed[] = [];
    for (let index = 0; index < 70; index += 1) {
      const judge = index < 10;
      const state = states[judge ? 0 : index % 15] ?? '';
      const officeTypeId = judge ? 'trial-judge' : (types[index % 11] ?? '');
      const office = await insertOffice(db, {
        state,
        officeTypeId,
        title: judge ? 'Fixture Judge' : 'Fixture Seat',
        scale: '0.95',
        pivot: '1',
        termFactor: '1',
        ease: '50',
        overallBase: String(0.95 - index * 0.01),
        rankBase: String(0.95 - index * 0.01),
      });
      rows.push({ id: office.id, state, officeTypeId });
    }
    return rows;
  }

  async function visitorPages(query: Record<string, string> = {}): Promise<string[][]> {
    const pages: string[][] = [];
    let cursor: string | null = null;
    do {
      const response = await list(null, { ...query, ...(cursor === null ? {} : { cursor }) });
      expect(response.status).toBe(200);
      const page: OfficeListPage = OfficeListPageSchema.parse(await response.json());
      pages.push(idsOf(page));
      cursor = page.nextCursor;
    } while (cursor !== null);
    return pages;
  }

  function mostOf(ids: readonly string[], rows: readonly Listed[], key: 'state' | 'officeTypeId') {
    const counts = new Map<string, number>();
    for (const id of ids) {
      const value = rows.find((row) => row.id === id)?.[key] ?? '';
      counts.set(value, (counts.get(value) ?? 0) + 1);
    }
    return Math.max(...counts.values());
  }

  it('mixes states and kinds, and pages through every office once', async () => {
    const nation = await insertNation();
    const byOpportunity = nation.map((row) => row.id);
    const { db } = testApp.deps;
    // Until a scoring run has made it, the list is by Opportunity.
    expect((await visitorPages({ limit: '24' })).flat()).toEqual(byOpportunity);
    await refreshOfficeOpeningOrder(db, TODAY);
    const { auth } = await viewer();
    for (const pages of [
      await visitorPages({ limit: '24' }),
      await visitorPages({ limit: '7', scope: 'nation' }),
      await allPages(auth, { limit: '10' }),
    ]) {
      const ids = pages.flat();
      const first = ids.slice(0, 24);
      expect(mostOf(first, nation, 'state')).toBeLessThanOrEqual(2);
      expect(mostOf(first, nation, 'officeTypeId')).toBeLessThanOrEqual(3);
      const judges = new Set(byOpportunity.slice(0, 10));
      expect(ids.slice(0, 12).some((id) => judges.has(id))).toBe(false);
      expect(ids[0]).toBe(byOpportunity[10]);
      expect([...ids].sort()).toEqual([...byOpportunity].sort());
    }
  });

  it('mixes one level alone in the same way, and pages through its offices once', async () => {
    const { db } = testApp.deps;
    // The five strongest of one state and kind, then two more in each of fourteen states.
    const states = (
      await db.execute<{ state: string }>(
        sql`select state::text as state from state_rules order by state limit 14`,
        'objects',
      )
    ).map((row) => row.state);
    const kinds = ['mayor', 'city-council', 'school-board', 'city-officer', 'township-board', 'community-college-board']; // prettier-ignore
    const local: Listed[] = [];
    const add = async (state: string, officeTypeId: string): Promise<void> => {
      const rank = String(0.95 - local.length * 0.01);
      const { id } = await insertOffice(db, { state, officeTypeId, title: 'Fixture Seat', rankBase: rank }); // prettier-ignore
      local.push({ id, state, officeTypeId });
    };
    for (let n = 0; n < 5; n += 1) {
      await add(states[0] ?? '', 'township-officer');
    }
    for (const [n, state] of states.entries()) {
      await add(state, kinds[(2 * n) % kinds.length] ?? '');
      await add(state, kinds[(2 * n + 1) % kinds.length] ?? '');
    }
    const county = await insertOffice(db, { officeTypeId: 'sheriff', rankBase: '0.99' });
    const byOpportunity = local.map((row) => row.id);
    // Until a scoring run has made it, the level is by Opportunity.
    expect((await visitorPages({ limit: '24', level: 'local' })).flat()).toEqual(byOpportunity);
    await refreshOfficeOpeningOrder(db, TODAY);
    const { auth } = await viewer();
    const read = await visitorPages({ limit: '24', level: 'local' });
    expect(mostOf(read[0] ?? [], local, 'state')).toBeLessThanOrEqual(2);
    expect(mostOf(read[0]?.slice(0, 12) ?? [], local, 'officeTypeId')).toBeLessThanOrEqual(3);
    for (const pages of [
      read,
      await visitorPages({ limit: '24', level: 'local' }),
      await visitorPages({ limit: '7', level: 'local', scope: 'nation' }),
      await allPages(auth, { limit: '10', level: 'local' }),
    ]) {
      expect(pages.flat()).toEqual(read.flat());
      expect([...pages.flat()].sort()).toEqual([...byOpportunity].sort());
    }
    // A level within one page keeps the order of the scores.
    expect((await visitorPages({ level: 'county' })).flat()).toEqual([county.id]);
  });

  it('leaves out an office retired since, and the list goes on', async () => {
    const nation = await insertNation();
    const { db } = testApp.deps;
    await refreshOfficeOpeningOrder(db, TODAY);
    const [first] = (await visitorPages()).flat();
    await db
      .update(offices)
      .set({ retiredAt: NOW })
      .where(eq(offices.id, first ?? ''));
    const ids = (await visitorPages()).flat();
    expect([...ids].sort()).toEqual(nation.map((row) => row.id).filter((id) => id !== first).sort()); // prettier-ignore
  });

  it('gives an office whose deadline passed since the last run its place by Opportunity again', async () => {
    const nation = await insertNation();
    const { db } = testApp.deps;
    // The weakest of all leads, for it shows a pay and a deadline: today.
    const last = nation.at(-1)?.id ?? '';
    await db
      .update(offices)
      .set({ payAnnualCents: 5_000_000, nextFilingDeadline: TODAY })
      .where(eq(offices.id, last));
    await refreshOfficeOpeningOrder(db, TODAY);
    const { officeTypeId } = nation.at(-1) ?? { officeTypeId: '' };
    const [type] = await db.execute<{ level: string }>(
      sql`select level from office_types where id = ${officeTypeId}`,
      'objects',
    );
    const level = type?.level ?? '';
    const before = (await visitorPages({ limit: '7' })).flat();
    expect(before[0]).toBe(last);
    const ofLevel = (await visitorPages({ limit: '7', level })).flat();
    expect(ofLevel).toContain(last);
    testApp.deps.clock.set(new Date(NOW.getTime() + 2 * 86_400_000));
    const after = (await visitorPages({ limit: '7' })).flat();
    expect(after).toEqual([...before.slice(1), last]);
    const levelAfter = (await visitorPages({ limit: '7', level })).flat();
    expect(levelAfter).toEqual([...ofLevel.filter((id) => id !== last), last]);
  });

  it('leaves every other list as it is', async () => {
    const nation = await insertNation();
    const { db } = testApp.deps;
    const plain = await viewer();
    const withIssue = await viewer();
    const district = await insertDistrict(db);
    const placed = await viewer([district.id]);
    const [issue] = await db.execute<{ id: string }>(
      sql`select id from issues order by sort limit 1`,
      'objects',
    );
    const issueId = issue?.id ?? '';
    await setUserIssues(db, withIssue.userId, [{ issueId, starred: true }]);
    for (const { id } of nation.slice(0, 30)) {
      await setOfficeIssues(db, id, [{ issueId, relevance: 3 }]);
    }
    for (const { id } of nation.slice(0, 40)) {
      await insertNextVote(db, { officeId: id, voteOn: plus(TODAY, 60) });
    }
    const state = nation[0]?.state ?? '';
    const lists = async () => [
      await allPages(withIssue.auth, { limit: '24' }),
      await allPages(plain.auth, { limit: '24', issue: issueId }),
      await allPages(placed.auth, { limit: '24', scope: 'nation' }),
      await allPages(plain.auth, { limit: '24', issue: issueId, level: 'local' }),
      await allPages(withIssue.auth, { limit: '24', level: 'local' }),
      ...(await Promise.all(
        [
          { state },
          { level: 'county,local' },
          { level: 'local', minPay: '0' },
          { level: 'local', q: 'fixture seat' },
          { level: 'local', sort: 'ease' },
          { level: 'local', state },
          { level: 'local', voteWithin: '180' },
          { voteWithin: '180' },
          { officeType: 'trial-judge' },
          { q: 'fixture seat' },
          { sort: 'impact' },
          { sort: 'ease' },
          { sort: 'overall' },
          { minImpact: '1' },
        ].map((query) => visitorPages({ limit: '24', ...query })),
      )),
    ];
    const before = await lists();
    expect(before[2]?.flat().length).toBeGreaterThan(0);
    expect(await refreshOfficeOpeningOrder(db, TODAY)).toBeGreaterThan(0);
    expect(await lists()).toEqual(before);
  });

  it('prefers an office whose filing is still open among equals', async () => {
    const nation = await insertNation();
    const { db } = testApp.deps;
    const open = nation[20]?.id ?? '';
    await db
      .update(offices)
      .set({ rankBase: '0.95' })
      .where(sql`office_type_id <> 'trial-judge'`);
    await db.update(offices).set({ nextFilingDeadline: plus(TODAY, 30) }).where(eq(offices.id, open)); // prettier-ignore
    await refreshOfficeOpeningOrder(db, TODAY);
    expect((await visitorPages()).flat()[0]).toBe(open);
  });
});
