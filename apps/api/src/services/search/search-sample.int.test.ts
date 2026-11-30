import { insertUser } from '@citizenrun/db/testing';
import { SearchResultSchema } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import { signIn } from '../../testing/auth.ts';
import { loadSampleBundle } from './testing/sample-bundle.fixtures.ts';
import { restorePowersAfterEachTest } from './testing/search-vocabulary.fixtures.ts';

// The search question on the committed sample bundle, loaded as the seed loads it. No count, slug
// or name of the sample is read.

const T0 = new Date('2027-03-05T12:00:30.000Z');
const SESSION_EXPIRES_AT = new Date('2027-06-01T00:00:00.000Z');
const SAMPLE_TIMEOUT_MS = 120_000;

restorePowersAfterEachTest();

describe('search on the sample bundle', () => {
  it("answers the spec's question", { timeout: SAMPLE_TIMEOUT_MS }, async () => {
    const testApp = await createTestApp();
    testApp.deps.clock.set(T0);
    const { db } = testApp.deps;
    await loadSampleBundle(db, T0);

    const [precondition] = await db.execute<{ n: number }>(
      sql`select count(*)::int as n from offices o
          join office_powers op on op.office_id = o.id and op.power_id = 'utility-rates'
          where o.retired_at is null`,
      'objects',
    );
    expect(
      precondition?.n,
      'the committed sample holds a live office with the utility-rates power',
    ).toBeGreaterThan(0);

    const user = await insertUser(db);
    const auth = await signIn(db, user, 'bearer', { expiresAt: SESSION_EXPIRES_AT });
    const response = await testApp.request.get('/v1/search', {
      auth,
      query: { q: 'Who sets my electric rates?' },
    });
    expect(response.status).toBe(200);
    const result = SearchResultSchema.parse(await response.json());
    expect(result.intent).toBe('power');
    const firstId = result.items[0]?.office.id ?? '';
    const [held] = await db.execute<{ n: number }>(
      sql`select count(*)::int as n from office_powers
          where office_id = ${firstId}::uuid and power_id = 'utility-rates'`,
      'objects',
    );
    expect(held?.n).toBe(1);
  });
});
