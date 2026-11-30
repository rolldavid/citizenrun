import {
  insertDistrict,
  insertDistrictFallback,
  insertJurisdiction,
  insertOffice,
  insertUser,
  setUserDistricts,
} from '@citizenrun/db/testing';
import { OfficeListPageSchema } from '@citizenrun/shared';
import type { OfficeListQuery, OfficeSort } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { signIn } from '../../testing/auth.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { listOfficeRows, NO_OFFICE_LIST_OPTIONS } from './list-offices.ts';
import type { OfficeListOptions, OfficeListRow } from './list-offices.ts';
import { officeListCursorOf } from './office-list-cursor.ts';
import type { OfficeListCursor } from './office-list-cursor.ts';
import { insertRankedFixture, RANKED_SEED } from './testing/ranked-fixture.ts';
import type { RankedFixture } from './testing/ranked-fixture.ts';

// L-office-list's rows (listOfficeRows) on the ranked fixture of the three fixture states: each row's
// resume cursor against E-EXP-01's own nextCursor, and L-explore-mix's two phase exclusions.

const NOW = new Date('2027-03-05T12:00:00.000Z');
// Pago Pago's date at NOW.
const TODAY = '2027-03-05';
const SESSION_EXPIRES_AT = new Date('2027-06-01T00:00:00.000Z');
const SORTS: readonly OfficeSort[] = ['opportunity', 'impact', 'ease', 'pay', 'deadline'];
const EVERYTHING = 500;

let testApp: TestApp;
let fixture: RankedFixture;

beforeEach(async () => {
  testApp = await createTestApp();
  testApp.deps.clock.set(NOW);
  fixture = await insertRankedFixture(testApp.deps.db);
  // Every fixture office closes filing within 90 days, so each sort reads every office.
  await testApp.deps.db.execute(
    sql`update offices set next_filing_deadline = ${TODAY}::date + (abs(hashtext(id::text)) % 90)`,
  );
});

function queryOf(
  scope: 'mine' | 'state' | 'nation',
  sort: OfficeSort,
  extra: Partial<OfficeListQuery> = {},
): OfficeListQuery {
  return { scope, includeContained: true, sort, limit: 20, ...extra };
}

function rows(
  userId: string,
  query: OfficeListQuery,
  limit: number,
  options: OfficeListOptions = NO_OFFICE_LIST_OPTIONS,
  cursor: OfficeListCursor | null = null,
): Promise<{ rows: OfficeListRow[]; hasMore: boolean; total: number | null }> {
  return listOfficeRows(
    testApp.deps,
    { viewer: { userId }, query, cursor, limit, now: NOW },
    options,
  );
}

/** The district ids of the fixture's offices in the given states. */
async function fixtureDistricts(states: readonly string[]): Promise<string[]> {
  const found = await testApp.deps.db.execute<{ id: string }>(
    sql`select distinct district_id as id from offices
        where state = any(${sql.param([...states])}::char(2)[]) order by district_id`,
    'objects',
  );
  return found.map((row) => row.id);
}

function visibleIn(states: readonly string[]): string[] {
  return fixture.offices
    .filter((office) => !office.hidden && states.includes(office.state))
    .map((office) => office.id)
    .sort();
}

/** A viewer with no user_issues row (single-issue mode, PB-12). */
async function plainViewer(): Promise<string> {
  return (await insertUser(testApp.deps.db)).id;
}

describe(`listOfficeRows (seed ${String(RANKED_SEED)})`, () => {
  it('rows resume where pages resume', async () => {
    const plain = await plainViewer();
    await setUserDistricts(testApp.deps.db, plain, await fixtureDistricts(['ZX', 'ZY', 'ZZ']));
    const viewers = [fixture.viewer.id, plain];
    for (const userId of viewers) {
      const auth = await signIn(testApp.deps.db, { id: userId }, 'bearer', {
        expiresAt: SESSION_EXPIRES_AT,
      });
      for (const scope of ['nation', 'state', 'mine'] as const) {
        if (scope === 'mine' && userId !== plain) {
          continue;
        }
        for (const sort of SORTS) {
          const label = `${userId === plain ? 'plain' : 'personal'} ${scope} ${sort}`;
          const extra = scope === 'state' ? { state: 'ZY' } : {};
          const query = queryOf(scope, sort, extra);
          const twenty = await rows(userId, query, 20);
          const twentyOne = await rows(userId, query, 21);
          expect(twenty.rows, label).toHaveLength(20);
          expect(twenty.hasMore, label).toBe(true);
          const last = twenty.rows[19];
          if (last === undefined) {
            throw new Error('Twenty rows hold no twentieth.');
          }
          const response = await testApp.request.get('/v1/offices', {
            auth,
            query: { scope, sort, limit: '20', ...extra },
          });
          expect(response.status, label).toBe(200);
          const page = OfficeListPageSchema.parse(await response.json());
          expect(
            page.items.map((item) => item.id),
            label,
          ).toEqual(twenty.rows.map((row) => row.id));
          expect(officeListCursorOf(sort, last.resume), label).toBe(page.nextCursor);
          const next = await rows(userId, query, 1, NO_OFFICE_LIST_OPTIONS, last.resume);
          expect(next.rows[0]?.id, label).toBe(twentyOne.rows[20]?.id);
        }
      }
    }
  });

  it("the state phase leaves out the viewer's districts", async () => {
    const { db } = testApp.deps;
    const jurisdiction = await insertJurisdiction(db, { state: 'ZX', name: 'Fixture ZX City' });
    const exact = await insertDistrict(db, { jurisdictionId: jurisdiction.id });
    const fallback = await insertDistrictFallback(db, { viaDistrictId: exact.id });
    const own = [
      (await insertOffice(db, { districtId: exact.id, state: 'ZX' })).id,
      (await insertOffice(db, { districtId: exact.id, state: 'ZX' })).id,
      (await insertOffice(db, { districtId: fallback.districtId, state: 'ZX' })).id,
    ];
    const plain = await plainViewer();
    for (const userId of [fixture.viewer.id, plain]) {
      await setUserDistricts(db, userId, [exact.id, fallback.districtId]);
      const query = queryOf('state', 'opportunity', { state: 'ZX' });
      const all = await rows(userId, query, EVERYTHING);
      expect(all.rows.map((row) => row.id)).toEqual(expect.arrayContaining(own));
      const options = { ...NO_OFFICE_LIST_OPTIONS, excludeViewerDistricts: true };
      for (const sort of SORTS) {
        const left = await rows(
          userId,
          queryOf('state', sort, { state: 'ZX' }),
          EVERYTHING,
          options,
        );
        const ids = left.rows.map((row) => row.id);
        expect(
          ids.filter((id) => own.includes(id)),
          sort,
        ).toEqual([]);
        expect([...ids].sort(), sort).toEqual(visibleIn(['ZX']));
      }
    }
  });

  it('the nation phase leaves out a state', async () => {
    const plain = await plainViewer();
    await setUserDistricts(testApp.deps.db, plain, await fixtureDistricts(['ZX', 'ZY', 'ZZ']));
    const options = { ...NO_OFFICE_LIST_OPTIONS, excludeStates: ['ZX'] };
    const expected = visibleIn(['ZY', 'ZZ']);
    // The bound scan (personal), PB-12's index-order read (plain) and the set path (plain, mine).
    const reads: [string, 'nation' | 'mine'][] = [
      [fixture.viewer.id, 'nation'],
      [plain, 'nation'],
      [plain, 'mine'],
    ];
    for (const [userId, scope] of reads) {
      for (const sort of SORTS) {
        const label = `${userId === plain ? 'plain' : 'personal'} ${scope} ${sort}`;
        const left = await rows(userId, queryOf(scope, sort), EVERYTHING, options);
        const ids = left.rows.map((row) => row.id);
        expect([...ids].sort(), label).toEqual(expected);
        const zx = new Set(visibleIn(['ZX']));
        expect(
          ids.filter((id) => zx.has(id)),
          label,
        ).toEqual([]);
      }
    }
  });
});
