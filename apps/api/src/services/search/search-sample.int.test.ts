import { insertUser, setUserDistricts } from '@citizenrun/db/testing';
import { SearchResultSchema } from '@citizenrun/shared';
import type { SearchItem, SearchResult } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { signIn } from '../../testing/auth.ts';
import { loadSampleBundle } from './testing/sample-bundle.fixtures.ts';
import { restorePowersAfterEachTest } from './testing/search-vocabulary.fixtures.ts';

type OfficeItem = Extract<SearchItem, { kind: 'office' }>;

/** The office items of a result, in order; user items come after them. */
function officeItems(result: SearchResult): OfficeItem[] {
  return result.items.flatMap((item) => (item.kind === 'office' ? [item] : []));
}

// The search question on the committed sample bundle, loaded as the seed loads it (D-927). No
// count, slug or name of the sample is read.

const T0 = new Date('2027-03-05T12:00:30.000Z');
const SESSION_EXPIRES_AT = new Date('2027-06-01T00:00:00.000Z');
const SAMPLE_TIMEOUT_MS = 120_000;
const QUESTION = 'Who sets my electric rates?';

restorePowersAfterEachTest();

async function ask(testApp: TestApp, districtIds: readonly string[]): Promise<SearchResult> {
  const { db } = testApp.deps;
  const user = await insertUser(db);
  await setUserDistricts(db, user.id, districtIds);
  const auth = await signIn(db, user, 'bearer', { expiresAt: SESSION_EXPIRES_AT });
  const response = await testApp.request.get('/v1/search', { auth, query: { q: QUESTION } });
  const text = await response.text();
  expect(response.status, text).toBe(200);
  return SearchResultSchema.parse(JSON.parse(text));
}

/** The ids among `officeIds` that hold the utility-rates power. */
async function holdingUtilityRates(
  testApp: TestApp,
  officeIds: readonly string[],
): Promise<Set<string>> {
  const rows = await testApp.deps.db.execute<{ office_id: string }>(
    sql`select office_id from office_powers
        where power_id = 'utility-rates' and office_id = any(${sql.param(officeIds)}::uuid[])`,
    'objects',
  );
  return new Set(rows.map((row) => row.office_id));
}

describe('search on the sample bundle', () => {
  it("answers the spec's question", { timeout: SAMPLE_TIMEOUT_MS }, async () => {
    const testApp = await createTestApp();
    testApp.deps.clock.set(T0);
    const { db } = testApp.deps;
    await loadSampleBundle(db, T0);

    // A live office of the sample that holds utility-rates, and its district.
    const [rateOffice] = await db.execute<{ id: string; state: string; district_id: string }>(
      sql`select o.id, o.state, o.district_id from offices o
          join office_powers op on op.office_id = o.id and op.power_id = 'utility-rates'
          join districts d on d.id = o.district_id
          where o.retired_at is null and not o.placeholder and d.retired_at is null
          order by o.id limit 1`,
      'objects',
    );
    expect(
      rateOffice,
      'the committed sample holds a live office with the utility-rates power',
    ).toBeDefined();
    if (rateOffice === undefined) {
      return;
    }

    // (a) No districts: power intent, utility-rates kept first, a utility-rates office on the page.
    const anywhere = await ask(testApp, []);
    expect(anywhere.intent).toBe('power');
    expect(anywhere.powers[0]?.powerId).toBe('utility-rates');
    const held = await holdingUtilityRates(
      testApp,
      officeItems(anywhere).map((item) => item.office.id),
    );
    expect(held.size).toBeGreaterThan(0);

    // (b) A viewer whose districts include that office's: the first item is an office of its
    // state with utility-rates (the viewer's districts come first).
    const local = await ask(testApp, [rateOffice.district_id]);
    expect(local.intent).toBe('power');
    const first = officeItems(local)[0]?.office;
    expect(first?.state).toBe(rateOffice.state);
    expect(await holdingUtilityRates(testApp, first === undefined ? [] : [first.id])).toEqual(
      new Set([first?.id]),
    );
  });
});
