import { insertRateCounter, insertUser } from '@citizenrun/db/testing';
import type { UserOverrides } from '@citizenrun/db/testing';
import { ERROR_CODES, ErrorEnvelopeSchema, SearchResultSchema } from '@citizenrun/shared';
import type { ErrorCode } from '@citizenrun/shared';
import { signToken } from '@citizenrun/shared/crypto';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { insertSearchWorld } from '../../services/search/testing/search-world.fixtures.ts';
import type { SearchWorld } from '../../services/search/testing/search-world.fixtures.ts';
import {
  restorePowersAfterEachTest,
  seedSearchVocabulary,
} from '../../services/search/testing/search-vocabulary.fixtures.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { signIn } from '../../testing/auth.ts';
import type { TestAuth, TestRequestOptions, TestResponse } from '../../testing/request.ts';

// E-EXP-05 POST /v1/search/:searchId/click: each case first runs a search that logs a row.

const T0 = new Date('2027-03-05T12:00:30.000Z');
const SESSION_EXPIRES_AT = new Date('2027-06-01T00:00:00.000Z');
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const CLICKS_PER_MINUTE = 60;
const MINUTE_MS = 60_000;
const FIXTURE_USER = '0195a7e0-0000-7000-8000-000000000001';

let testApp: TestApp;
let world: SearchWorld;
restorePowersAfterEachTest();

beforeEach(async () => {
  testApp = await createTestApp();
  testApp.deps.clock.set(T0);
  await seedSearchVocabulary(testApp.deps.db);
  world = await insertSearchWorld(testApp.deps.db);
});

type Logged = { userId: string; auth: TestAuth; searchId: string; shown: string[]; rowId: string };

/** A signed-in viewer and one logged search of theirs: its searchId, shown office ids and row id. */
async function loggedSearch(
  kind: 'bearer' | 'cookie' = 'bearer',
  overrides: UserOverrides = {},
): Promise<Logged> {
  const user = await insertUser(testApp.deps.db, overrides);
  const bearer = await signIn(testApp.deps.db, user, 'bearer', { expiresAt: SESSION_EXPIRES_AT });
  const response = await testApp.request.get('/v1/search', {
    auth: bearer,
    query: { q: 'Who sets my electric rates?' },
  });
  expect(response.status).toBe(200);
  const result = SearchResultSchema.parse(await response.json());
  const [row] = await testApp.deps.db.execute<{ id: string }>(
    sql`select id::text as id from search_log order by id desc limit 1`,
    'objects',
  );
  expect(result.searchId).not.toBeNull();
  expect(result.items.length).toBeGreaterThan(1);
  const auth =
    kind === 'bearer'
      ? bearer
      : await signIn(testApp.deps.db, user, 'cookie', { expiresAt: SESSION_EXPIRES_AT });
  return {
    userId: user.id,
    auth,
    searchId: result.searchId ?? '',
    shown: result.items.flatMap((item) => (item.kind === 'office' ? [item.office.id] : [])),
    rowId: row?.id ?? '',
  };
}

function click(
  searchId: string,
  body: unknown,
  options: TestRequestOptions = {},
): Promise<TestResponse> {
  return testApp.request.post(`/v1/search/${searchId}/click`, { ...options, body });
}

async function clicked(rowId: string): Promise<string | null> {
  const [row] = await testApp.deps.db.execute<{ clicked_office_id: string | null }>(
    sql`select clicked_office_id from search_log where id = ${rowId}::bigint`,
    'objects',
  );
  return row?.clicked_office_id ?? null;
}

async function expectEnvelope(
  response: TestResponse,
  code: ErrorCode,
  fields?: Record<string, string>,
): Promise<unknown> {
  expect(response.status).toBe(ERROR_CODES[code].status);
  expect(response.headers.get('x-request-id')).toMatch(UUID_PATTERN);
  expect(response.headers.get('cache-control')).toBe('no-store');
  const body: unknown = await response.json();
  expect(ErrorEnvelopeSchema.safeParse(body).success).toBe(true);
  expect(body).toMatchObject({ error: { code, message: ERROR_CODES[code].message } });
  if (fields !== undefined) {
    expect(body).toMatchObject({ error: { fields } });
  }
  return body;
}

/** The token's payload part decoded, changed by `change`, encoded again with the old MAC. */
function reworded(token: string, change: (payload: Record<string, unknown>) => void): string {
  const [body, mac] = token.split('.');
  const payload = JSON.parse(Buffer.from(body ?? '', 'base64url').toString('utf8')) as Record<
    string,
    unknown
  >; // a token this test's search just made
  change(payload);
  return `${Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url')}.${mac ?? ''}`;
}

describe('POST /v1/search/:searchId/click', () => {
  it('ok', async () => {
    const logged = await loggedSearch();
    const response = await click(
      logged.searchId,
      { officeId: logged.shown[0] },
      { auth: logged.auth },
    );
    expect(response.status).toBe(204);
    expect(await response.text()).toBe('');
    expect(await clicked(logged.rowId)).toBe(logged.shown[0]);
  });

  it('rejects invalid input', async () => {
    const logged = await loggedSearch();
    await expectEnvelope(
      await click(logged.searchId, {}, { auth: logged.auth }),
      'invalid_request',
      {
        officeId: 'required',
      },
    );
    await expectEnvelope(
      await click(logged.searchId, { officeId: 'x' }, { auth: logged.auth }),
      'invalid_request',
      { officeId: 'invalid_format' },
    );
    if (logged.auth.kind !== 'bearer') {
      throw new Error('The logged search signs in by bearer.');
    }
    const malformed = await testApp.app.request(
      new URL(`/v1/search/${logged.searchId}/click`, testApp.deps.env.PUBLIC_URL).toString(),
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-OS-Client': 'ios/1.4.0',
          Authorization: `Bearer ${logged.auth.token}`,
        },
        body: '{"officeId":',
      },
    );
    expect(malformed.status).toBe(400);
    expect(await clicked(logged.rowId)).toBeNull();
  });

  it('envelope on every error', async () => {
    const logged = await loggedSearch();
    await expectEnvelope(
      await click(logged.searchId, {}, { auth: logged.auth }),
      'invalid_request',
    );
    await expectEnvelope(
      await click('abc', { officeId: logged.shown[0] }, { auth: logged.auth }),
      'not_found',
    );
    await expectEnvelope(
      await click(logged.searchId, { officeId: FIXTURE_USER }, { auth: logged.auth }),
      'not_in_results',
    );
    await expectEnvelope(
      await click(logged.searchId, { officeId: logged.shown[0] }, { auth: null }),
      'unauthenticated',
    );
  });

  it('requires a session', async () => {
    const logged = await loggedSearch();
    await expectEnvelope(
      await click(logged.searchId, { officeId: logged.shown[0] }, { auth: null }),
      'unauthenticated',
    );
    await expectEnvelope(
      await click(
        logged.searchId,
        { officeId: logged.shown[0] },
        { auth: { kind: 'bearer', token: 'A'.repeat(43) } },
      ),
      'unauthenticated',
    );
    expect(await clicked(logged.rowId)).toBeNull();
  });

  it('checks origin on cookie writes', async () => {
    const logged = await loggedSearch('cookie');
    const body = { officeId: logged.shown[0] };
    await expectEnvelope(
      await click(logged.searchId, body, { auth: logged.auth, origin: null }),
      'origin_rejected',
    );
    await expectEnvelope(
      await click(logged.searchId, body, {
        auth: logged.auth,
        origin: 'https://evil.example.test',
      }),
      'origin_rejected',
    );
    await expectEnvelope(
      await click(logged.searchId, body, { auth: logged.auth, client: 'ios/1.4.0' }),
      'origin_rejected',
    );
    expect(await clicked(logged.rowId)).toBeNull();
    const bearer = await loggedSearch();
    const response = await click(
      bearer.searchId,
      { officeId: bearer.shown[0] },
      { auth: bearer.auth, origin: null },
    );
    expect(response.status).toBe(204);
  });

  it('suspended accounts cannot write', async () => {
    const logged = await loggedSearch('bearer', {
      status: 'suspended',
      suspendedAt: T0,
      suspendedReason: 'other',
    });
    await expectEnvelope(
      await click(logged.searchId, { officeId: logged.shown[0] }, { auth: logged.auth }),
      'account_suspended',
    );
    expect(await clicked(logged.rowId)).toBeNull();
  });

  it('rate-limited', async () => {
    const logged = await loggedSearch();
    const windowStart = new Date(Math.floor(T0.getTime() / MINUTE_MS) * MINUTE_MS);
    await insertRateCounter(testApp.deps.db, {
      key: `u:${logged.userId}:sclick:1m`,
      windowStart,
      count: CLICKS_PER_MINUTE,
    });
    const response = await click(
      logged.searchId,
      { officeId: logged.shown[0] },
      { auth: logged.auth },
    );
    await expectEnvelope(response, 'rate_limited');
    expect(response.headers.get('retry-after')).toBe('30');
    expect(await clicked(logged.rowId)).toBeNull();
  });

  it('repeat is safe', async () => {
    const logged = await loggedSearch();
    const body = { officeId: logged.shown[0] };
    expect((await click(logged.searchId, body, { auth: logged.auth })).status).toBe(204);
    expect((await click(logged.searchId, body, { auth: logged.auth })).status).toBe(204);
    expect(await clicked(logged.rowId)).toBe(logged.shown[0]);
  });

  it('the first click wins', async () => {
    const logged = await loggedSearch();
    expect(
      (await click(logged.searchId, { officeId: logged.shown[0] }, { auth: logged.auth })).status,
    ).toBe(204);
    expect(
      (await click(logged.searchId, { officeId: logged.shown[1] }, { auth: logged.auth })).status,
    ).toBe(204);
    expect(await clicked(logged.rowId)).toBe(logged.shown[0]);
  });

  it('bad tokens are 404', async () => {
    const logged = await loggedSearch();
    const body = { officeId: logged.shown[0] };
    const tokens = [
      reworded(logged.searchId, (payload) => {
        payload['r'] = String(Number(logged.rowId) + 1);
      }),
      reworded(logged.searchId, (payload) => {
        payload['e'] = Number(payload['e']) + 3600;
      }),
      `${logged.searchId.split('.')[0] ?? ''}.${'A'.repeat(43)}`,
      signToken(testApp.deps.keyRing, 'unsubscribe', { u: FIXTURE_USER, t: 'all' }, 1800, T0),
      '1',
      'abc',
    ];
    const bodies: unknown[] = [];
    for (const token of tokens) {
      const response = await click(token, body, { auth: logged.auth });
      const envelope = await expectEnvelope(response, 'not_found');
      bodies.push(envelope);
    }
    const withoutIds = bodies.map((envelope) => JSON.stringify(envelope));
    expect(new Set(withoutIds).size).toBe(1);
    expect(await clicked(logged.rowId)).toBeNull();
  });

  it('an expired token is 404', async () => {
    const logged = await loggedSearch();
    testApp.deps.clock.advance(31 * 60_000);
    await expectEnvelope(
      await click(logged.searchId, { officeId: logged.shown[0] }, { auth: logged.auth }),
      'not_found',
    );
    expect(await clicked(logged.rowId)).toBeNull();
  });

  it('an office that was not shown is 422', async () => {
    const logged = await loggedSearch();
    const unshown = [...world.officeIdByType.values()].find((id) => !logged.shown.includes(id));
    expect(unshown).toBeDefined();
    await expectEnvelope(
      await click(logged.searchId, { officeId: unshown }, { auth: logged.auth }),
      'not_in_results',
    );
    expect(await clicked(logged.rowId)).toBeNull();
  });

  it('a row removed by retention is 404', async () => {
    const logged = await loggedSearch();
    await testApp.deps.db.execute(sql`delete from search_log where id = ${logged.rowId}::bigint`);
    await expectEnvelope(
      await click(logged.searchId, { officeId: logged.shown[0] }, { auth: logged.auth }),
      'not_found',
    );
  });
});
