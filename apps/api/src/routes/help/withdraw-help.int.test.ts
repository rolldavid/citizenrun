import { helpOffers } from '@citizenrun/db';
import {
  insertCandidacy,
  insertElection,
  insertHelpOffer,
  insertJurisdiction,
  insertOffice,
  insertPerson,
  insertRateCounter,
  insertUser,
} from '@citizenrun/db/testing';
import type { UserOverrides } from '@citizenrun/db/testing';
import {
  ERROR_CODES,
  ErrorEnvelopeSchema,
  ListHelpOffersResponseSchema,
  WithdrawHelpResponseSchema,
} from '@citizenrun/shared';
import type { ErrorCode } from '@citizenrun/shared';
import { and, eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { signIn } from '../../testing/auth.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import type { TestAuth, TestRequestOptions, TestResponse } from '../../testing/request.ts';

// E-HELP-02: TEST-api-HELP for DELETE /v1/users/:id/help.
const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const DAY_MS = 24 * 60 * MINUTE_MS;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const UNKNOWN_ID = '00000000-0000-7000-8000-00000000ffff';
// help.write: 20 a minute per user.
const HELP_WRITES_PER_MINUTE = 20;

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

async function member(
  overrides: UserOverrides = {},
  kind: 'bearer' | 'cookie' = 'bearer',
): Promise<Signed> {
  const row = await insertUser(testApp.deps.db, overrides);
  return { id: row.id, auth: await signIn(testApp.deps.db, row, kind) };
}

/** A user who owns a claimed person with a candidacy in the fixture state. */
async function candidate(): Promise<Signed> {
  const user = await member({ dmPolicy: 'everyone' });
  const jurisdiction = await insertJurisdiction(testApp.deps.db, { state: 'ZZ' });
  const office = await insertOffice(testApp.deps.db, { jurisdictionId: jurisdiction.id });
  const election = await insertElection(testApp.deps.db, { officeId: office.id });
  const person = await insertPerson(testApp.deps.db, { claimedBy: user.id });
  await insertCandidacy(testApp.deps.db, { personId: person.id, electionId: election.id });
  return user;
}

function withdraw(targetId: string, options: TestRequestOptions = {}): Promise<TestResponse> {
  return testApp.request.delete(`/v1/users/${targetId}/help`, options);
}

async function withdrawn(targetId: string, auth: TestAuth): Promise<void> {
  const response = await withdraw(targetId, { auth });
  expect(response.status).toBe(200);
  expect(WithdrawHelpResponseSchema.parse(await response.json())).toEqual({ offered: false });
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

async function offerRow(userId: string, candidateUserId: string) {
  const [row] = await testApp.deps.db
    .select()
    .from(helpOffers)
    .where(and(eq(helpOffers.userId, userId), eq(helpOffers.candidateUserId, candidateUserId)));
  return row;
}

async function supporters(auth: TestAuth): Promise<string[]> {
  const response = await testApp.request.get('/v1/me/help-offers', { auth });
  expect(response.status).toBe(200);
  const page = ListHelpOffersResponseSchema.parse(await response.json());
  return page.items.map((item) => item.user.id);
}

describe('DELETE /v1/users/:id/help', () => {
  it('ok', async () => {
    const viewer = await member();
    const target = await member();
    await insertHelpOffer(testApp.deps.db, { userId: viewer.id, candidateUserId: target.id });
    await withdrawn(target.id, viewer.auth);
    expect((await offerRow(viewer.id, target.id))?.withdrawnAt?.toISOString()).toBe(
      now().toISOString(),
    );
  });

  it('rejects invalid input', async () => {
    const viewer = await member();
    const text = await expectEnvelope(
      await withdraw('not-a-uuid', { auth: viewer.auth }),
      'invalid_request',
    );
    expect(JSON.parse(text)).toMatchObject({ error: { fields: { id: 'invalid_format' } } });
  });

  it('envelope on every error', async () => {
    await expectEnvelope(await withdraw(UNKNOWN_ID), 'unauthenticated');
    const viewer = await member();
    await expectEnvelope(await withdraw('not-a-uuid', { auth: viewer.auth }), 'invalid_request');
    await expectEnvelope(await withdraw(UNKNOWN_ID, { auth: viewer.auth }), 'not_found');
  });

  it('requires a session', async () => {
    const target = await member();
    await expectEnvelope(await withdraw(target.id), 'unauthenticated');
    const row = await insertUser(testApp.deps.db);
    const expired = await signIn(testApp.deps.db, row, 'bearer', {
      authenticatedAt: new Date(now().getTime() - 100 * DAY_MS),
      expiresAt: new Date(now().getTime() - MINUTE_MS),
    });
    await insertHelpOffer(testApp.deps.db, { userId: row.id, candidateUserId: target.id });
    await expectEnvelope(await withdraw(target.id, { auth: expired }), 'unauthenticated');
    expect((await offerRow(row.id, target.id))?.withdrawnAt).toBeNull();
  });

  it('checks origin on cookie writes', async () => {
    const target = await member();
    const viewer = await member({}, 'cookie');
    await insertHelpOffer(testApp.deps.db, { userId: viewer.id, candidateUserId: target.id });
    const { auth } = viewer;
    await expectEnvelope(await withdraw(target.id, { auth, origin: null }), 'origin_rejected');
    await expectEnvelope(
      await withdraw(target.id, { auth, origin: 'https://evil.example.test' }),
      'origin_rejected',
    );
    expect((await offerRow(viewer.id, target.id))?.withdrawnAt).toBeNull();
    expect((await withdraw(target.id, { auth })).status).toBe(200);
  });

  it('suspended accounts cannot write', async () => {
    const target = await member();
    const viewer = await member({
      status: 'suspended',
      suspendedAt: now(),
      suspendedReason: 'other',
    });
    await insertHelpOffer(testApp.deps.db, { userId: viewer.id, candidateUserId: target.id });
    await expectEnvelope(await withdraw(target.id, { auth: viewer.auth }), 'account_suspended');
    expect((await offerRow(viewer.id, target.id))?.withdrawnAt).toBeNull();
  });

  it('hides what the viewer may not see', async () => {
    // Any users row may be addressed; only an unknown id is 404, with the same body every time.
    const viewer = await member();
    const first = await expectEnvelope(
      await withdraw(UNKNOWN_ID, { auth: viewer.auth }),
      'not_found',
    );
    const second = await expectEnvelope(
      await withdraw('00000000-0000-7000-8000-00000000fffe', { auth: viewer.auth }),
      'not_found',
    );
    expect(second).toBe(first);
    const suspended = await member({
      status: 'suspended',
      suspendedAt: now(),
      suspendedReason: 'other',
    });
    await insertHelpOffer(testApp.deps.db, { userId: viewer.id, candidateUserId: suspended.id });
    await withdrawn(suspended.id, viewer.auth);
  });

  it('rate-limited', async () => {
    const viewer = await member();
    const target = await member();
    const windowStart = new Date(Math.floor(now().getTime() / MINUTE_MS) * MINUTE_MS);
    await insertRateCounter(testApp.deps.db, {
      key: `u:${viewer.id}:help:1m`,
      windowStart,
      count: HELP_WRITES_PER_MINUTE,
    });
    const response = await withdraw(target.id, { auth: viewer.auth });
    await expectEnvelope(response, 'rate_limited');
    const left = Math.ceil((windowStart.getTime() + MINUTE_MS - now().getTime()) / SECOND_MS);
    expect(response.headers.get('retry-after')).toBe(String(left));
  });

  it("withdrawing removes the offerer from the candidate's Supporters list and keeps the row", async () => {
    const viewer = await member();
    const target = await candidate();
    expect(
      (await testApp.request.post(`/v1/users/${target.id}/help`, { auth: viewer.auth })).status,
    ).toBe(200);
    expect(await supporters(target.auth)).toEqual([viewer.id]);
    await withdrawn(target.id, viewer.auth);
    expect(await supporters(target.auth)).toEqual([]);
    const row = await offerRow(viewer.id, target.id);
    expect(row).toBeDefined();
    expect(row?.withdrawnAt).not.toBeNull();
  });

  it('a repeat returns 200', async () => {
    const viewer = await member();
    const target = await member();
    await insertHelpOffer(testApp.deps.db, { userId: viewer.id, candidateUserId: target.id });
    await withdrawn(target.id, viewer.auth);
    const first = (await offerRow(viewer.id, target.id))?.withdrawnAt?.toISOString();
    testApp.deps.clock.set(new Date(now().getTime() + SECOND_MS));
    await withdrawn(target.id, viewer.auth);
    // The first withdrawal's time stands.
    expect((await offerRow(viewer.id, target.id))?.withdrawnAt?.toISOString()).toBe(first);
    // With no offer at all, the answer is the same.
    const stranger = await member();
    await withdrawn(stranger.id, viewer.auth);
  });

  it('an unknown user id gets 404', async () => {
    const viewer = await member();
    await expectEnvelope(await withdraw(UNKNOWN_ID, { auth: viewer.auth }), 'not_found');
  });

  it('re-offering clears withdrawn_at without a second daily count', async () => {
    const viewer = await member();
    const target = await candidate();
    const offer = () => testApp.request.post(`/v1/users/${target.id}/help`, { auth: viewer.auth });
    expect((await offer()).status).toBe(200);
    const created = (await offerRow(viewer.id, target.id))?.createdAt.toISOString();
    await withdrawn(target.id, viewer.auth);
    testApp.deps.clock.set(new Date(now().getTime() + MINUTE_MS));
    expect((await offer()).status).toBe(200);
    const row = await offerRow(viewer.id, target.id);
    expect(row?.withdrawnAt).toBeNull();
    // Still one row with its first time: the daily limit counts it once.
    expect(row?.createdAt.toISOString()).toBe(created);
    const rows = await testApp.deps.db
      .select()
      .from(helpOffers)
      .where(eq(helpOffers.userId, viewer.id));
    expect(rows).toHaveLength(1);
  });
});
