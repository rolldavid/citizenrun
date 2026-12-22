import { helpOffers } from '@citizenrun/db';
import {
  insertBlock,
  insertConversation,
  insertHelpOffer,
  insertRateCounter,
  insertUser,
} from '@citizenrun/db/testing';
import type { UserOverrides } from '@citizenrun/db/testing';
import { ERROR_CODES, ErrorEnvelopeSchema, ListHelpOffersResponseSchema } from '@citizenrun/shared';
import type { ErrorCode, ListHelpOffersResponse } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { signIn } from '../../testing/auth.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import type { TestAuth, TestResponse } from '../../testing/request.ts';

// E-HELP-03: TEST-api-HELP for GET /v1/me/help-offers.
const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const DAY_MS = 24 * 60 * MINUTE_MS;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
// social.list: 60 a minute per user.
const LISTS_PER_MINUTE = 60;

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp();
  const now = testApp.deps.clock.now();
  testApp.deps.clock.set(
    new Date(Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS + 5 * SECOND_MS),
  );
});

type Signed = { id: string; auth: TestAuth };

function now(): Date {
  return testApp.deps.clock.now();
}

function ago(ms: number): Date {
  return new Date(now().getTime() - ms);
}

async function member(overrides: UserOverrides = {}): Promise<Signed> {
  const row = await insertUser(testApp.deps.db, overrides);
  return { id: row.id, auth: await signIn(testApp.deps.db, row, 'bearer') };
}

function list(auth: TestAuth | null, query: Record<string, string> = {}): Promise<TestResponse> {
  return testApp.request.get('/v1/me/help-offers', { auth, query });
}

async function pageOf(
  auth: TestAuth,
  query: Record<string, string> = {},
): Promise<ListHelpOffersResponse> {
  const response = await list(auth, query);
  expect(response.status).toBe(200);
  return ListHelpOffersResponseSchema.parse(await response.json());
}

function idsOf(page: ListHelpOffersResponse): string[] {
  return page.items.map((item) => item.user.id);
}

async function expectEnvelope(response: TestResponse, code: ErrorCode): Promise<string> {
  expect(response.status).toBe(ERROR_CODES[code].status);
  expect(response.headers.get('x-request-id')).toMatch(UUID_PATTERN);
  const text = await response.text();
  const body: unknown = JSON.parse(text);
  expect(ErrorEnvelopeSchema.safeParse(body).success).toBe(true);
  expect(body).toMatchObject({ error: { code, message: ERROR_CODES[code].message } });
  return text;
}

/** `count` offers to the candidate from new users, newest first in the returned order. */
async function offersTo(candidateUserId: string, count: number): Promise<string[]> {
  const ids: Array<{ id: string; at: Date }> = [];
  for (let index = 0; index < count; index += 1) {
    const offerer = await insertUser(testApp.deps.db);
    // Two offers share each time, so the id breaks the tie.
    const at = ago((Math.floor(index / 2) + 1) * MINUTE_MS);
    await testApp.deps.db
      .insert(helpOffers)
      .values({ userId: offerer.id, candidateUserId, createdAt: at });
    ids.push({ id: offerer.id, at });
  }
  return ids
    .sort((a, b) => b.at.getTime() - a.at.getTime() || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0))
    .map((entry) => entry.id);
}

describe('GET /v1/me/help-offers', () => {
  it('ok', async () => {
    const viewer = await member();
    const offerer = await member();
    const offer = await insertHelpOffer(testApp.deps.db, {
      userId: offerer.id,
      candidateUserId: viewer.id,
      createdAt: ago(MINUTE_MS),
    });
    const page = await pageOf(viewer.auth);
    expect(page.nextCursor).toBeNull();
    expect(page.items).toEqual([
      {
        user: expect.objectContaining({ id: offerer.id }),
        offeredAt: offer.createdAt.toISOString(),
        conversationId: null,
      },
    ]);
  });

  it('rejects invalid input', async () => {
    const viewer = await member();
    for (const query of [
      { direction: 'sideways' },
      { limit: '0' },
      { limit: '51' },
      { limit: 'many' },
      { cursor: 'x'.repeat(513) },
    ]) {
      await expectEnvelope(await list(viewer.auth, query), 'invalid_request');
    }
  });

  it('envelope on every error', async () => {
    await expectEnvelope(await list(null), 'unauthenticated');
    const viewer = await member();
    await expectEnvelope(await list(viewer.auth, { limit: '0' }), 'invalid_request');
    await expectEnvelope(await list(viewer.auth, { cursor: 'not!a!cursor' }), 'invalid_cursor');
  });

  it('requires a session', async () => {
    await expectEnvelope(await list(null), 'unauthenticated');
    const row = await insertUser(testApp.deps.db);
    const expired = await signIn(testApp.deps.db, row, 'bearer', {
      authenticatedAt: ago(100 * DAY_MS),
      expiresAt: ago(MINUTE_MS),
    });
    await expectEnvelope(await list(expired), 'unauthenticated');
  });

  it('rate-limited', async () => {
    const viewer = await member();
    const windowStart = new Date(Math.floor(now().getTime() / MINUTE_MS) * MINUTE_MS);
    await insertRateCounter(testApp.deps.db, {
      key: `u:${viewer.id}:list:1m`,
      windowStart,
      count: LISTS_PER_MINUTE,
    });
    const response = await list(viewer.auth);
    await expectEnvelope(response, 'rate_limited');
    const left = Math.ceil((windowStart.getTime() + MINUTE_MS - now().getTime()) / SECOND_MS);
    expect(response.headers.get('retry-after')).toBe(String(left));
  });

  it('the candidate sees offers received and the offerer sees offers made', async () => {
    const candidate = await member();
    const offerer = await member();
    const other = await member();
    await insertHelpOffer(testApp.deps.db, {
      userId: offerer.id,
      candidateUserId: candidate.id,
      createdAt: ago(2 * MINUTE_MS),
    });
    await insertHelpOffer(testApp.deps.db, {
      userId: offerer.id,
      candidateUserId: other.id,
      createdAt: ago(MINUTE_MS),
    });
    expect(idsOf(await pageOf(candidate.auth, { direction: 'received' }))).toEqual([offerer.id]);
    expect(idsOf(await pageOf(candidate.auth, { direction: 'made' }))).toEqual([]);
    expect(idsOf(await pageOf(offerer.auth, { direction: 'made' }))).toEqual([
      other.id,
      candidate.id,
    ]);
    expect(idsOf(await pageOf(offerer.auth, { direction: 'received' }))).toEqual([]);
    // Another user's list is never reachable: each viewer reads only their own.
    expect(idsOf(await pageOf(other.auth))).toEqual([offerer.id]);
  });

  it('withdrawn offers are absent', async () => {
    const candidate = await member();
    const standing = await member();
    const gone = await member();
    await insertHelpOffer(testApp.deps.db, { userId: standing.id, candidateUserId: candidate.id });
    await insertHelpOffer(testApp.deps.db, {
      userId: gone.id,
      candidateUserId: candidate.id,
      withdrawnAt: ago(MINUTE_MS),
    });
    expect(idsOf(await pageOf(candidate.auth))).toEqual([standing.id]);
    expect(idsOf(await pageOf(gone.auth, { direction: 'made' }))).toEqual([]);
  });

  it('a blocked offerer is absent', async () => {
    const candidate = await member();
    const blocked = await member();
    const blocker = await member();
    const suspended = await member();
    const kept = await member();
    for (const offerer of [blocked, blocker, suspended, kept]) {
      await insertHelpOffer(testApp.deps.db, { userId: offerer.id, candidateUserId: candidate.id });
    }
    // Blocks written outside the API, so the offers stay stored.
    await insertBlock(testApp.deps.db, { blockerId: candidate.id, blockedId: blocked.id });
    await insertBlock(testApp.deps.db, { blockerId: blocker.id, blockedId: candidate.id });
    await testApp.deps.db.execute(sqlSuspend(suspended.id, now()));
    expect(idsOf(await pageOf(candidate.auth))).toEqual([kept.id]);
    // The blocked side does not see the candidate in its offers made either.
    expect(idsOf(await pageOf(blocked.auth, { direction: 'made' }))).toEqual([]);
    expect(idsOf(await pageOf(blocker.auth, { direction: 'made' }))).toEqual([]);
  });

  it('the default direction is received', async () => {
    const candidate = await member();
    const offerer = await member();
    await insertHelpOffer(testApp.deps.db, { userId: offerer.id, candidateUserId: candidate.id });
    expect(await pageOf(candidate.auth)).toEqual(
      await pageOf(candidate.auth, { direction: 'received' }),
    );
    expect(idsOf(await pageOf(offerer.auth))).toEqual([]);
  });

  it('conversationId is set for an active pair conversation and null for a declined one', async () => {
    const candidate = await member();
    const active = await member();
    const request = await member();
    const declined = await member();
    const none = await member();
    const nonMember = await member();
    for (const offerer of [active, request, declined, none, nonMember]) {
      await insertHelpOffer(testApp.deps.db, { userId: offerer.id, candidateUserId: candidate.id });
    }
    const activeConversation = await insertConversation(testApp.deps.db, {
      users: [active.id, candidate.id],
    });
    const requestConversation = await insertConversation(testApp.deps.db, {
      users: [request.id, candidate.id],
      status: 'request',
      requestedBy: request.id,
    });
    await insertConversation(testApp.deps.db, {
      users: [declined.id, candidate.id],
      status: 'declined',
      requestedBy: declined.id,
      declinedAt: ago(DAY_MS),
    });
    // A pair row whose member rows are missing is not the viewer's conversation.
    await insertConversation(testApp.deps.db, {
      users: [nonMember.id, candidate.id],
      members: 'none',
    });
    const page = await pageOf(candidate.auth);
    const byUser = new Map(page.items.map((item) => [item.user.id, item.conversationId]));
    expect(byUser.get(active.id)).toBe(activeConversation.id);
    expect(byUser.get(request.id)).toBe(requestConversation.id);
    expect(byUser.get(declined.id)).toBeNull();
    expect(byUser.get(none.id)).toBeNull();
    expect(byUser.get(nonMember.id)).toBeNull();
    // The offerer sees the same conversation from the other side.
    const made = await pageOf(active.auth, { direction: 'made' });
    expect(made.items.map((item) => item.conversationId)).toEqual([activeConversation.id]);
  });

  it('pages with cursors', async () => {
    const candidate = await member();
    const expected = await offersTo(candidate.id, 60);
    const seen: string[] = [];
    const sizes: number[] = [];
    let cursor: string | null = null;
    do {
      const query: Record<string, string> = { limit: '25' };
      if (cursor !== null) {
        query['cursor'] = cursor;
      }
      const page = await pageOf(candidate.auth, query);
      sizes.push(page.items.length);
      seen.push(...idsOf(page));
      cursor = page.nextCursor;
    } while (cursor !== null);
    expect(sizes).toEqual([25, 25, 10]);
    expect(seen).toEqual(expected);
  });

  it('a tampered cursor gets 400 invalid_cursor', async () => {
    const candidate = await member();
    await offersTo(candidate.id, 3);
    const first = await pageOf(candidate.auth, { limit: '1' });
    const cursor = first.nextCursor ?? '';
    expect(cursor).not.toBe('');
    const decoded = Buffer.from(cursor, 'base64url').toString('utf8');
    const tampered = Buffer.from(decoded.replace('"at"', '"t"'), 'utf8').toString('base64url');
    for (const bad of [tampered, `${cursor}!`, Buffer.from('{}').toString('base64url')]) {
      await expectEnvelope(await list(candidate.auth, { cursor: bad }), 'invalid_cursor');
    }
  });

  it('no query per item', async () => {
    const one = await member();
    const many = await member();
    await offersTo(one.id, 1);
    await offersTo(many.id, 20);
    expect((await pageOf(one.auth)).items).toHaveLength(1);
    const forOne = testApp.statementCount();
    expect((await pageOf(many.auth)).items).toHaveLength(20);
    expect(testApp.statementCount()).toBe(forOne);
  });
});

function sqlSuspend(userId: string, at: Date) {
  return sql`update users set status = 'suspended', suspended_at = ${at.toISOString()}::timestamptz,
             suspended_reason = 'other' where id = ${userId}::uuid`;
}
