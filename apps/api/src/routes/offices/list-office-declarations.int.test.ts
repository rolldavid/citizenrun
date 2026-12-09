import {
  insertBlock,
  insertDeclaration,
  insertDistrict,
  insertElection,
  insertJurisdiction,
  insertOffice,
  insertUser,
} from '@citizenrun/db/testing';
import {
  ERROR_CODES,
  ErrorEnvelopeSchema,
  PublicDeclarationViewPageSchema,
} from '@citizenrun/shared';
import type { ErrorCode, PublicDeclarationViewPage } from '@citizenrun/shared';
import { marker } from '@citizenrun/shared/testing';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { signIn } from '../../testing/auth.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import type { TestAuth, TestRequestOptions, TestResponse } from '../../testing/request.ts';

// E-OFF-10: TEST-api-OFF for GET /v1/offices/:id/declarations. Every civic row is a factory row.
const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const DAY_MS = 24 * 60 * MINUTE_MS;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const UNKNOWN_OFFICE = '00000000-0000-7000-8000-00000000ffff';
// civic_read's logged-out rule: 240 a minute per address, held in memory at half per replica (D-240).
const LOGGED_OUT_PER_REPLICA = 120;

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp();
  // Early in a minute, so a burst of requests shares one window.
  const now = testApp.deps.clock.now();
  testApp.deps.clock.set(
    new Date(Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS + 5 * SECOND_MS),
  );
});

async function cityOffice() {
  const { db } = testApp.deps;
  const jurisdiction = await insertJurisdiction(db, { kind: 'city', timezone: 'America/Chicago' });
  const district = await insertDistrict(db, { jurisdictionId: jurisdiction.id, level: 'local' });
  return insertOffice(db, { jurisdictionId: jurisdiction.id, districtId: district.id });
}

/** A public, open declaration of a new user on the office, announced `minutesAgo` before the clock. */
async function listed(
  officeId: string,
  minutesAgo = 60,
  overrides: Parameters<typeof insertDeclaration>[1] = {},
) {
  const announcedAt = new Date(testApp.deps.clock.now().getTime() - minutesAgo * MINUTE_MS);
  return insertDeclaration(testApp.deps.db, { officeId, public: true, announcedAt, ...overrides });
}

function list(officeId: string, options: TestRequestOptions = {}): Promise<TestResponse> {
  return testApp.request.get(`/v1/offices/${officeId}/declarations`, options);
}

async function pageOf(
  officeId: string,
  options: TestRequestOptions = {},
): Promise<PublicDeclarationViewPage> {
  const response = await list(officeId, options);
  expect(response.status).toBe(200);
  return PublicDeclarationViewPageSchema.parse(await response.json());
}

async function expectEnvelope(response: TestResponse, code: ErrorCode): Promise<string> {
  expect(response.status).toBe(ERROR_CODES[code].status);
  expect(response.headers.get('x-request-id')).toMatch(UUID_PATTERN);
  expect(response.headers.get('cache-control')).toBe('no-store');
  const text = await response.text();
  const body: unknown = JSON.parse(text);
  expect(ErrorEnvelopeSchema.safeParse(body).success).toBe(true);
  expect(body).toMatchObject({ error: { code, message: ERROR_CODES[code].message } });
  return text;
}

async function signedIn(): Promise<{ userId: string; auth: TestAuth }> {
  const user = await insertUser(testApp.deps.db);
  return { userId: user.id, auth: await signIn(testApp.deps.db, user, 'bearer') };
}

describe('GET /v1/offices/:id/declarations', () => {
  it('ok', async () => {
    const office = await cityOffice();
    const row = await listed(office.id);
    const page = await pageOf(office.id);
    expect(page.items.map((item) => item.id)).toEqual([row.id]);
    expect(page.items[0]?.declaredAt).toBe(row.announcedAt?.toISOString());
    expect(page.items[0]?.office).toMatchObject({ id: office.id, slug: office.slug });
    expect(page.items[0]?.user.id).toBe(row.userId);
    expect(page.nextCursor).toBeNull();
  });

  it('rejects invalid input', async () => {
    const office = await cityOffice();
    const badId = await expectEnvelope(await list('not-a-uuid'), 'invalid_request');
    expect(JSON.parse(badId)).toMatchObject({ error: { fields: { id: expect.any(String) } } });
    for (const limit of ['0', '51', 'many']) {
      const text = await expectEnvelope(
        await list(office.id, { query: { limit } }),
        'invalid_request',
      );
      expect(JSON.parse(text)).toMatchObject({ error: { fields: { limit: expect.any(String) } } });
    }
    await expectEnvelope(
      await list(office.id, { query: { cursor: 'a'.repeat(513) } }),
      'invalid_request',
    );
  });

  it('envelope on every error', async () => {
    const office = await cityOffice();
    await expectEnvelope(await list('not-a-uuid'), 'invalid_request');
    await expectEnvelope(await list(office.id, { query: { cursor: 'x' } }), 'invalid_cursor');
    await expectEnvelope(await list(UNKNOWN_OFFICE), 'not_found');
    await expectEnvelope(await list(office.id, { client: null }), 'client_header_required');
  });

  it('allows logged-out reads', async () => {
    const office = await cityOffice();
    await listed(office.id);
    const response = await list(office.id);
    expect(response.status).toBe(200);
    const page = PublicDeclarationViewPageSchema.parse(await response.json());
    expect(page.items).toHaveLength(1);
    expect(page.items[0]?.user.viewer).toEqual({ following: false });
  });

  it('hides what the viewer may not see', async () => {
    const unknown = await expectEnvelope(await list(UNKNOWN_OFFICE), 'not_found');
    const other = await expectEnvelope(
      await list('00000000-0000-7000-8000-00000000fffe'),
      'not_found',
    );
    expect(unknown).toBe(other);
  });

  it('a retired office still answers', async () => {
    const office = await cityOffice();
    const { db } = testApp.deps;
    const retired = await insertOffice(db, {
      jurisdictionId: office.jurisdictionId,
      districtId: office.districtId,
      retiredAt: testApp.deps.clock.now(),
    });
    const row = await listed(retired.id);
    const page = await pageOf(retired.id);
    expect(page.items.map((item) => item.id)).toEqual([row.id]);
    expect(page.items[0]?.office.retiredAt).not.toBeNull();
  });

  it('pages with cursors', async () => {
    const office = await cityOffice();
    const rows = [];
    for (let index = 0; index < 25; index += 1) {
      rows.push(await listed(office.id, 100 - index));
    }
    // Newest announcement first.
    const expected = rows.map((row) => row.id).reverse();
    const seen: string[] = [];
    const sizes: number[] = [];
    let cursor: string | null = null;
    do {
      const query: Record<string, string> = { limit: '10' };
      if (cursor !== null) {
        query['cursor'] = cursor;
      }
      const page: PublicDeclarationViewPage = await pageOf(office.id, { query });
      sizes.push(page.items.length);
      seen.push(...page.items.map((item) => item.id));
      cursor = page.nextCursor;
    } while (cursor !== null);
    expect(sizes).toEqual([10, 10, 5]);
    expect(seen).toEqual(expected);
    const first = await pageOf(office.id, { query: { limit: '1' } });
    const decoded: unknown = JSON.parse(
      Buffer.from(first.nextCursor ?? '', 'base64url').toString('utf8'),
    );
    const tampered = (value: unknown): string =>
      Buffer.from(JSON.stringify(value)).toString('base64url');
    await expectEnvelope(
      await list(office.id, { query: { cursor: tampered({ ...(decoded as object), i: 'x' }) } }),
      'invalid_cursor',
    );
    // A sort value the database could not compare is refused before the query.
    for (const key of ['2026-02-30T00:00:00.000000', '2026-01-01T24:00:00.000000', 'soon']) {
      await expectEnvelope(
        await list(office.id, { query: { cursor: tampered({ s: [key], i: rows[0]?.id }) } }),
        'invalid_cursor',
      );
    }
  });

  it('no query per item', async () => {
    const { auth } = await signedIn();
    const one = await cityOffice();
    const many = await cityOffice();
    await listed(one.id);
    for (let index = 0; index < 20; index += 1) {
      await listed(many.id, 100 - index);
    }
    expect((await pageOf(one.id, { auth })).items).toHaveLength(1);
    const forOne = testApp.statementCount();
    expect((await pageOf(many.id, { auth })).items).toHaveLength(20);
    expect(testApp.statementCount()).toBe(forOne);
  });

  it('rate-limited', async () => {
    const office = await cityOffice();
    const ip = '203.0.113.41';
    for (let n = 1; n <= LOGGED_OUT_PER_REPLICA; n += 1) {
      const allowed = await list(office.id, { ip });
      expect(allowed.status, `request ${String(n)}`).toBe(200);
    }
    const refused = await list(office.id, { ip });
    await expectEnvelope(refused, 'rate_limited');
    expect(Number(refused.headers.get('retry-after'))).toBeGreaterThan(0);
    expect(Number(refused.headers.get('retry-after'))).toBeLessThanOrEqual(60);
    expect((await list(office.id, { ip: '203.0.113.42' })).status).toBe(200);
  });

  it("says they're running, not verified", async () => {
    const office = await cityOffice();
    await listed(office.id);
    // The raw body, before any schema strips a key.
    const page = JSON.parse(await (await list(office.id)).text()) as {
      items: Array<{ user: object }>;
    };
    const item = page.items[0];
    expect(Object.keys(item ?? {}).sort()).toEqual(['declaredAt', 'id', 'office', 'user']);
    expect(Object.keys(item?.user ?? {}).sort()).toEqual([
      'avatar',
      'claimedPerson',
      'handle',
      'id',
      'name',
      'viewer',
    ]);
  });

  it('nothing private in the list', async () => {
    const office = await cityOffice();
    const mark = marker();
    const lower = mark.toLowerCase();
    await listed(office.id, 60, {
      ballotLine: `party:${lower}`,
      nameInAlerts: true,
      planState: {
        steps: { [`step_${lower}`]: { done: true, doneAt: '2026-01-01T00:00:00.000Z' } },
      },
    });
    const { auth } = await signedIn();
    for (const options of [{}, { auth }]) {
      const response = await list(office.id, options);
      expect(response.status).toBe(200);
      const text = await response.text();
      expect(PublicDeclarationViewPageSchema.parse(JSON.parse(text)).items).toHaveLength(1);
      for (const key of ['ballotLine', 'electionId', 'planState', 'nameInAlerts']) {
        expect(text).not.toContain(`"${key}"`);
      }
      expect(text).not.toContain(mark);
      expect(text).not.toContain(lower);
    }
  });

  it('a private declaration is never listed', async () => {
    const office = await cityOffice();
    const { userId, auth } = await signedIn();
    await insertDeclaration(testApp.deps.db, { userId, officeId: office.id });
    expect((await pageOf(office.id)).items).toEqual([]);
    expect((await pageOf(office.id, { auth })).items).toEqual([]);
  });

  it('cache headers', async () => {
    const office = await cityOffice();
    await listed(office.id);
    expect((await list(office.id)).headers.get('cache-control')).toBe('private, no-cache');
    const { auth } = await signedIn();
    expect((await list(office.id, { auth })).headers.get('cache-control')).toBe('no-store');
  });

  it('a declaration past its deadline by more than 14 days leaves the list', async () => {
    const office = await cityOffice();
    const { db } = testApp.deps;
    const deadline = new Date(testApp.deps.clock.now().getTime() - 20 * DAY_MS)
      .toISOString()
      .slice(0, 10);
    const election = await insertElection(db, {
      officeId: office.id,
      electionDate: new Date(testApp.deps.clock.now().getTime() + 90 * DAY_MS)
        .toISOString()
        .slice(0, 10),
      filingDeadline: deadline,
    });
    await listed(office.id, 60, { electionId: election.id });
    const shown = await listed(office.id, 30);
    expect((await pageOf(office.id)).items.map((item) => item.id)).toEqual([shown.id]);
  });
});

describe('GET /v1/offices/:id/declarations and blocks', () => {
  const DIRECTIONS = ['a blocks b', 'b blocks a'] as const;

  /** Established active users A, B and C, each with a public declaration on a fresh office, and the block of `direction`. */
  async function world(direction: (typeof DIRECTIONS)[number]) {
    const { db } = testApp.deps;
    const office = await cityOffice();
    const users = [await insertUser(db), await insertUser(db), await insertUser(db)];
    const [a, b, c] = users;
    if (a === undefined || b === undefined || c === undefined) {
      throw new Error('Three users were made.');
    }
    const declarations = {
      a: (await listed(office.id, 30, { userId: a.id })).id,
      b: (await listed(office.id, 20, { userId: b.id })).id,
      c: (await listed(office.id, 10, { userId: c.id })).id,
    };
    const block =
      direction === 'a blocks b'
        ? { blockerId: a.id, blockedId: b.id }
        : { blockerId: b.id, blockedId: a.id };
    await insertBlock(db, block);
    const auth = async (user: { id: string }) => signIn(db, user, 'bearer');
    return {
      officeId: office.id,
      ids: { a: a.id, b: b.id, c: c.id },
      declarations,
      as: { a: await auth(a), b: await auth(b), c: await auth(c) },
      unblock: () =>
        db.execute(
          sql`delete from blocks where blocker_id = ${block.blockerId}::uuid and blocked_id = ${block.blockedId}::uuid`,
        ),
    };
  }

  async function userIds(officeId: string, auth: TestAuth | null): Promise<string[]> {
    const page = await pageOf(officeId, { auth });
    return page.items.map((item) => item.user.id).sort();
  }

  it("a blocked pair sees neither the other's declaration", async () => {
    for (const direction of DIRECTIONS) {
      const w = await world(direction);
      const asA = await pageOf(w.officeId, { auth: w.as.a });
      expect(
        asA.items.map((item) => item.user.id),
        direction,
      ).not.toContain(w.ids.b);
      expect(asA.items.map((item) => item.id).sort(), direction).toEqual(
        [w.declarations.a, w.declarations.c].sort(),
      );
      const asB = await pageOf(w.officeId, { auth: w.as.b });
      expect(
        asB.items.map((item) => item.user.id),
        direction,
      ).not.toContain(w.ids.a);
      expect(asB.items.map((item) => item.id).sort(), direction).toEqual(
        [w.declarations.b, w.declarations.c].sort(),
      );
    }
  });

  it('logged out and a third user see both', async () => {
    for (const direction of DIRECTIONS) {
      const w = await world(direction);
      const all = [w.ids.a, w.ids.b, w.ids.c].sort();
      expect(await userIds(w.officeId, null), direction).toEqual(all);
      expect(await userIds(w.officeId, w.as.c), direction).toEqual(all);
    }
  });

  it('after the unblock both are listed', async () => {
    for (const direction of DIRECTIONS) {
      const w = await world(direction);
      await w.unblock();
      const all = [w.ids.a, w.ids.b, w.ids.c].sort();
      expect(await userIds(w.officeId, w.as.a), direction).toEqual(all);
      expect(await userIds(w.officeId, w.as.b), direction).toEqual(all);
    }
  });
});
