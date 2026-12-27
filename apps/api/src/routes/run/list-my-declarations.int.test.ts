import { declarations } from '@citizenrun/db';
import {
  insertCandidacy,
  insertDeclaration,
  insertDistrict,
  insertElection,
  insertJurisdiction,
  insertOffice,
  insertRateCounter,
  insertUser,
} from '@citizenrun/db/testing';
import { addDays } from '@citizenrun/rules';
import {
  DeclarationViewPageSchema,
  ERROR_CODES,
  ErrorEnvelopeSchema,
  localDateTimeIn,
} from '@citizenrun/shared';
import type { DeclarationViewPage, ErrorCode } from '@citizenrun/shared';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { signIn } from '../../testing/auth.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import type { TestAuth, TestResponse } from '../../testing/request.ts';

// E-RUN-02: TEST-api-RUN and TEST-api-ME for GET /v1/me/declarations.
const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const DAY_MS = 24 * 60 * MINUTE_MS;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const PATH = '/v1/me/declarations';
// run_read: 300 a minute per user.
const RUN_READS_PER_MINUTE = 300;
const ZONE = 'America/Chicago';

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp();
  const now = testApp.deps.clock.now();
  testApp.deps.clock.set(
    new Date(Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS + 5 * SECOND_MS),
  );
});

function now(): Date {
  return testApp.deps.clock.now();
}

async function user() {
  const row = await insertUser(testApp.deps.db);
  return { userId: row.id, auth: await signIn(testApp.deps.db, row, 'bearer') };
}

function list(auth: TestAuth | null, query: Record<string, string> = {}): Promise<TestResponse> {
  return testApp.request.get(PATH, { auth, query });
}

async function pageOf(
  auth: TestAuth,
  query: Record<string, string> = {},
): Promise<DeclarationViewPage> {
  const response = await list(auth, query);
  expect(response.status).toBe(200);
  return DeclarationViewPageSchema.parse(await response.json());
}

async function expectEnvelope(response: TestResponse, code: ErrorCode) {
  expect(response.status).toBe(ERROR_CODES[code].status);
  expect(response.headers.get('x-request-id')).toMatch(UUID_PATTERN);
  expect(response.headers.get('cache-control')).toBe('no-store');
  const body = ErrorEnvelopeSchema.strict().parse(await response.json());
  expect(body.error.code).toBe(code);
  expect(body.error.message).toBe(ERROR_CODES[code].message);
  return body;
}

/** `count` offices of one fixture county. */
async function offices(count: number) {
  const { db } = testApp.deps;
  const jurisdiction = await insertJurisdiction(db, { timezone: ZONE });
  const district = await insertDistrict(db, { jurisdictionId: jurisdiction.id });
  const rows = [];
  for (let index = 0; index < count; index += 1) {
    rows.push(await insertOffice(db, { jurisdictionId: jurisdiction.id, districtId: district.id }));
  }
  return rows;
}

/** `count` open declarations of the user on new offices, a second apart and oldest first. */
async function declarationsOf(userId: string, count: number) {
  const rows = [];
  for (const office of await offices(count)) {
    rows.push(
      await insertDeclaration(testApp.deps.db, {
        userId,
        officeId: office.id,
        createdAt: new Date(now().getTime() - (count - rows.length) * SECOND_MS),
      }),
    );
  }
  return rows;
}

describe('GET /v1/me/declarations', () => {
  it('ok', async () => {
    const { userId, auth } = await user();
    const [row] = await declarationsOf(userId, 1);
    const page = await pageOf(auth);
    expect(page.items.map((item) => item.id)).toEqual([row?.id]);
    expect(page.nextCursor).toBeNull();
    expect(page.items[0]).toMatchObject({
      isPublic: false,
      ballotLine: null,
      stepsDone: 0,
      petition: null,
      filed: false,
      publicListed: false,
    });
  });

  it('rejects invalid input', async () => {
    const { auth } = await user();
    const status = await expectEnvelope(await list(auth, { status: 'x' }), 'invalid_request');
    expect(status.error.fields).toEqual({ status: 'invalid_value' });
    for (const limit of ['0', '51']) {
      const body = await expectEnvelope(await list(auth, { limit }), 'invalid_request');
      expect(body.error.fields).toEqual({ limit: 'out_of_range' });
    }
  });

  it('envelope on every error', async () => {
    await expectEnvelope(await list(null), 'unauthenticated');
    const { auth } = await user();
    await expectEnvelope(await list(auth, { limit: 'many' }), 'invalid_request');
    await expectEnvelope(await list(auth, { cursor: 'not a cursor' }), 'invalid_cursor');
  });

  it('requires a session', async () => {
    await expectEnvelope(await list(null), 'unauthenticated');
    const row = await insertUser(testApp.deps.db);
    const expired = await signIn(testApp.deps.db, row, 'bearer', {
      authenticatedAt: new Date(now().getTime() - 100 * DAY_MS),
      expiresAt: new Date(now().getTime() - MINUTE_MS),
    });
    await expectEnvelope(await list(expired), 'unauthenticated');
  });

  it('rate-limited', async () => {
    const { userId, auth } = await user();
    const windowStart = new Date(Math.floor(now().getTime() / MINUTE_MS) * MINUTE_MS);
    await insertRateCounter(testApp.deps.db, {
      key: `u:${userId}:runread:1m`,
      windowStart,
      count: RUN_READS_PER_MINUTE,
    });
    const response = await list(auth);
    await expectEnvelope(response, 'rate_limited');
    const left = Math.ceil((windowStart.getTime() + MINUTE_MS - now().getTime()) / SECOND_MS);
    expect(response.headers.get('retry-after')).toBe(String(left));
  });

  it('pages with cursors', async () => {
    const { userId, auth } = await user();
    const rows = await declarationsOf(userId, 25);
    const expected = rows
      .map((row) => row.id)
      .sort()
      .reverse();
    const seen: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const page: DeclarationViewPage = await pageOf(auth, {
        limit: '10',
        ...(cursor === null ? {} : { cursor }),
      });
      seen.push(...page.items.map((item) => item.id));
      cursor = page.nextCursor;
      pages += 1;
    } while (cursor !== null);
    expect(pages).toBe(3);
    expect(seen).toEqual(expected);
    const first = await pageOf(auth, { limit: '10' });
    const tampered = `${String(first.nextCursor)}x`.replace(/^./, 'Z');
    await expectEnvelope(await list(auth, { cursor: tampered }), 'invalid_cursor');
    const foreign = Buffer.from(JSON.stringify({ i: 'not-a-uuid' })).toString('base64url');
    await expectEnvelope(await list(auth, { cursor: foreign }), 'invalid_cursor');
  });

  it('no query per item', async () => {
    const many = await user();
    await declarationsOf(many.userId, 20);
    const one = await user();
    await declarationsOf(one.userId, 1);
    // The session's first request also marks it seen; measure the requests after it.
    await pageOf(one.auth);
    await pageOf(many.auth);
    await pageOf(one.auth);
    const forOne = testApp.statementCount();
    const page = await pageOf(many.auth);
    expect(page.items).toHaveLength(20);
    expect(testApp.statementCount()).toBe(forOne);
  });

  it('open by default', async () => {
    const { userId, auth } = await user();
    const [open, ended] = await declarationsOf(userId, 2);
    await testApp.deps.db
      .update(declarations)
      .set({ endedAt: now() })
      .where(eq(declarations.id, String(ended?.id)));
    const page = await pageOf(auth);
    expect(page.items.map((item) => item.id)).toEqual([open?.id]);
  });

  it('ended and all', async () => {
    const { userId, auth } = await user();
    const [office] = await offices(1);
    const officeId = String(office?.id);
    const ended = await insertDeclaration(testApp.deps.db, {
      userId,
      officeId,
      createdAt: new Date(now().getTime() - 2 * DAY_MS),
      endedAt: new Date(now().getTime() - DAY_MS),
    });
    const open = await insertDeclaration(testApp.deps.db, { userId, officeId });
    const endedPage = await pageOf(auth, { status: 'ended' });
    expect(endedPage.items.map((item) => item.id)).toEqual([ended.id]);
    expect(endedPage.items[0]?.endedAt).toBe(ended.endedAt?.toISOString());
    const all = await pageOf(auth, { status: 'all' });
    expect(all.items.map((item) => item.id)).toEqual([open.id, ended.id]);
    expect((await pageOf(auth, { status: 'open' })).items.map((item) => item.id)).toEqual([
      open.id,
    ]);
  });

  it("only the viewer's rows", async () => {
    const viewer = await user();
    const other = await user();
    const mine = await declarationsOf(viewer.userId, 2);
    await declarationsOf(other.userId, 3);
    const page = await pageOf(viewer.auth, { status: 'all' });
    expect(page.items.map((item) => item.id).sort()).toEqual(mine.map((row) => row.id).sort());
  });

  it('publicListed follows the listing rule', async () => {
    const { userId, auth } = await user();
    const { db } = testApp.deps;
    const today = localDateTimeIn(ZONE, now()).date;
    const [plain, hidden, matched, stale, recent] = await offices(5);
    const listedOf = async (officeId: string | undefined) => {
      const page = await pageOf(auth);
      return page.items.find((item) => item.office.id === officeId)?.publicListed;
    };
    const declare = (
      officeId: string | undefined,
      extra: Parameters<typeof insertDeclaration>[1],
    ) => insertDeclaration(db, { userId, officeId: String(officeId), public: true, ...extra });

    await declare(plain?.id, {});
    await declare(hidden?.id, { hiddenAt: now() });
    const candidacy = await insertCandidacy(db);
    await declare(matched?.id, { candidacyId: candidacy.id });
    const staleElection = await insertElection(db, {
      officeId: String(stale?.id),
      filingDeadline: addDays(today, -15),
      electionDate: addDays(today, 30),
    });
    await declare(stale?.id, { electionId: staleElection.id });
    const recentElection = await insertElection(db, {
      officeId: String(recent?.id),
      filingDeadline: addDays(today, -14),
      electionDate: addDays(today, 30),
    });
    await declare(recent?.id, { electionId: recentElection.id });

    expect(await listedOf(plain?.id)).toBe(true);
    expect(await listedOf(hidden?.id)).toBe(false);
    expect(await listedOf(matched?.id)).toBe(false);
    expect(await listedOf(stale?.id)).toBe(false);
    expect(await listedOf(recent?.id)).toBe(true);
  });

  it('gives the day of the election a run is for, past or to come', async () => {
    const { db } = testApp.deps;
    const { userId, auth } = await user();
    const past = '2020-11-03';
    const office = await insertOffice(db);
    const election = await insertElection(db, { officeId: office.id, electionDate: past });
    await insertDeclaration(db, { userId, officeId: office.id, electionId: election.id });
    await insertDeclaration(db, { userId });
    const { items } = await pageOf(auth);
    expect(items.map((item) => item.electionDate).sort()).toEqual([past, null].sort());
  });
});
