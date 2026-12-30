import { helpOffers } from '@citizenrun/db';
import {
  insertBlock,
  insertCandidacy,
  insertConversation,
  insertDeclaration,
  insertElection,
  insertFollow,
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
  LIMITS,
  OfferHelpResponseSchema,
  PersonDetailSchema,
} from '@citizenrun/shared';
import type { DmPolicy, ErrorCode, OfferHelpResponse } from '@citizenrun/shared';
import { and, eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { flagsOf } from '../../deps.ts';
import { signIn } from '../../testing/auth.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { queuedJobs } from '../../testing/jobs.ts';
import type { TestAuth, TestRequestOptions, TestResponse } from '../../testing/request.ts';

// E-HELP-01: TEST-api-HELP and TEST-help-offers for POST /v1/users/:id/help (CTL-52, INV-26).
const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const UNKNOWN_ID = '00000000-0000-7000-8000-00000000ffff';
// help.write: 20 a minute per user.
const HELP_WRITES_PER_MINUTE = 20;
// A state of the test's own; its candidate_tools row is on by default.
const STATE = 'ZZ';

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

/** A finished, established user signed in by bearer unless told otherwise. */
async function member(
  overrides: UserOverrides = {},
  kind: 'bearer' | 'cookie' = 'bearer',
): Promise<Signed> {
  const row = await insertUser(testApp.deps.db, overrides);
  return { id: row.id, auth: await signIn(testApp.deps.db, row, kind) };
}

async function officeIn(state: string) {
  const jurisdiction = await insertJurisdiction(testApp.deps.db, { state });
  return insertOffice(testApp.deps.db, { jurisdictionId: jurisdiction.id });
}

/** A user who owns a claimed person with a candidacy in `state`; messages from everyone by default. */
async function candidate(overrides: UserOverrides = {}, state = STATE): Promise<Signed> {
  const user = await member({ dmPolicy: 'everyone', ...overrides });
  const office = await officeIn(state);
  const election = await insertElection(testApp.deps.db, { officeId: office.id });
  const person = await insertPerson(testApp.deps.db, { claimedBy: user.id });
  await insertCandidacy(testApp.deps.db, { personId: person.id, electionId: election.id });
  return user;
}

/** A user with a public, open declaration in `state`. */
async function declarer(): Promise<Signed> {
  const user = await member({ dmPolicy: 'everyone' });
  const office = await officeIn(STATE);
  await insertDeclaration(testApp.deps.db, {
    userId: user.id,
    officeId: office.id,
    electionId: null,
    public: true,
  });
  return user;
}

function offer(targetId: string, options: TestRequestOptions = {}): Promise<TestResponse> {
  return testApp.request.post(`/v1/users/${targetId}/help`, options);
}

function withdraw(targetId: string, auth: TestAuth): Promise<TestResponse> {
  return testApp.request.delete(`/v1/users/${targetId}/help`, { auth });
}

async function offered(targetId: string, auth: TestAuth): Promise<OfferHelpResponse> {
  const response = await offer(targetId, { auth });
  expect(response.status).toBe(200);
  return OfferHelpResponseSchema.parse(await response.json());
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

async function offerRows(userId: string) {
  return testApp.deps.db.select().from(helpOffers).where(eq(helpOffers.userId, userId));
}

async function offerRow(userId: string, candidateUserId: string) {
  const [row] = await testApp.deps.db
    .select()
    .from(helpOffers)
    .where(and(eq(helpOffers.userId, userId), eq(helpOffers.candidateUserId, candidateUserId)));
  return row;
}

async function pairRow(a: string, b: string) {
  const [row] = await testApp.deps.db.execute<{ id: string; status: string; requestedBy: string }>(
    sql`select id, status, requested_by as "requestedBy" from conversations
        where user_a = least(${a}::uuid, ${b}::uuid) and user_b = greatest(${a}::uuid, ${b}::uuid)`,
    'objects',
  );
  return row ?? null;
}

/** Everything an offer could have written into a chat of two people. */
async function chatRows() {
  const [row] = await testApp.deps.db.execute<{ messages: number; conversations: number }>(
    sql`select (select count(*)::int from messages) as messages,
               (select count(*)::int from conversations) as conversations`,
    'objects',
  );
  return row;
}
const NONE = { messages: 0, conversations: 0 };

/** The help_offer notices queued for the pair. */
async function notices(userId: string, candidateUserId: string): Promise<unknown[]> {
  const jobs = await queuedJobs(testApp.deps.db, 'notify.event');
  return jobs
    .map((job) => job.data)
    .filter(
      (data) =>
        typeof data === 'object' &&
        data !== null &&
        'event' in data &&
        data.event === 'help_offer' &&
        'userId' in data &&
        data.userId === userId &&
        'candidateUserId' in data &&
        data.candidateUserId === candidateUserId,
    );
}

async function turnOffDms(): Promise<void> {
  await testApp.deps.db.execute(sql`update app_flags set enabled = false where key = 'dms_open'`);
  flagsOf(testApp.deps).invalidate();
}

/** `count` offers by the user to new users, the oldest at `oldest`, the rest a minute apart. */
async function priorOffers(userId: string, count: number, oldest: Date): Promise<void> {
  for (let index = 0; index < count; index += 1) {
    const other = await insertUser(testApp.deps.db);
    await testApp.deps.db.insert(helpOffers).values({
      userId,
      candidateUserId: other.id,
      createdAt: new Date(oldest.getTime() + index * MINUTE_MS),
    });
  }
}

describe('POST /v1/users/:id/help', () => {
  it('ok', async () => {
    // An offer to an eligible claimed candidate records the row and enqueues one notice. It writes no
    // message and opens no conversation, also while private messages are open and not encrypted.
    const viewer = await member();
    const target = await candidate();
    const answer = await offered(target.id, viewer.auth);
    expect(answer).toEqual({ offered: true, conversationId: null });
    const row = await offerRow(viewer.id, target.id);
    expect(row?.withdrawnAt).toBeNull();
    expect(row?.createdAt.toISOString()).toBe(now().toISOString());
    expect(row?.notifiedAt?.toISOString()).toBe(now().toISOString());
    expect(await chatRows()).toEqual(NONE);
    expect(await notices(viewer.id, target.id)).toHaveLength(1);
  });

  it('rejects invalid input', async () => {
    const viewer = await member();
    const text = await expectEnvelope(
      await offer('not-a-uuid', { auth: viewer.auth }),
      'invalid_request',
    );
    expect(JSON.parse(text)).toMatchObject({ error: { fields: { id: 'invalid_format' } } });
  });

  it('envelope on every error', async () => {
    await expectEnvelope(await offer(UNKNOWN_ID), 'unauthenticated');
    const viewer = await member();
    await expectEnvelope(await offer('not-a-uuid', { auth: viewer.auth }), 'invalid_request');
    await expectEnvelope(await offer(UNKNOWN_ID, { auth: viewer.auth }), 'not_found');
    await expectEnvelope(await offer(viewer.id, { auth: viewer.auth }), 'help_not_available');
  });

  it('requires a session', async () => {
    const target = await candidate();
    await expectEnvelope(await offer(target.id), 'unauthenticated');
    const row = await insertUser(testApp.deps.db);
    const expired = await signIn(testApp.deps.db, row, 'bearer', {
      authenticatedAt: ago(100 * DAY_MS),
      expiresAt: ago(MINUTE_MS),
    });
    await expectEnvelope(await offer(target.id, { auth: expired }), 'unauthenticated');
    expect(await offerRows(row.id)).toHaveLength(0);
  });

  it('needs finished onboarding', async () => {
    const target = await candidate();
    const viewer = await member({ onboardingStep: 'issues', onboardedAt: null });
    await expectEnvelope(await offer(target.id, { auth: viewer.auth }), 'onboarding_incomplete');
    expect(await offerRows(viewer.id)).toHaveLength(0);
  });

  it('checks origin on cookie writes', async () => {
    const target = await candidate();
    const viewer = await member({}, 'cookie');
    const { auth } = viewer;
    await expectEnvelope(await offer(target.id, { auth, origin: null }), 'origin_rejected');
    await expectEnvelope(
      await offer(target.id, { auth, origin: 'https://evil.example.test' }),
      'origin_rejected',
    );
    await expectEnvelope(await offer(target.id, { auth, client: 'ios/1.4.0' }), 'origin_rejected');
    expect(await offerRows(viewer.id)).toHaveLength(0);
    expect((await offer(target.id, { auth })).status).toBe(200);
    const bearer = await member();
    expect((await offer(target.id, { auth: bearer.auth, origin: null })).status).toBe(200);
  });

  it('suspended accounts cannot write', async () => {
    const target = await candidate();
    const viewer = await member({
      status: 'suspended',
      suspendedAt: now(),
      suspendedReason: 'other',
    });
    await expectEnvelope(await offer(target.id, { auth: viewer.auth }), 'account_suspended');
    expect(await offerRows(viewer.id)).toHaveLength(0);
    expect((await testApp.request.get('/v1/me/help-offers', { auth: viewer.auth })).status).toBe(
      200,
    );
  });

  it('hides what the viewer may not see', async () => {
    const viewer = await member();
    const missing = await expectEnvelope(
      await offer(UNKNOWN_ID, { auth: viewer.auth }),
      'not_found',
    );
    const suspended = await candidate({
      status: 'suspended',
      suspendedAt: now(),
      suspendedReason: 'other',
    });
    const deleting = await candidate({ status: 'deleting' });
    const blocker = await candidate();
    await insertBlock(testApp.deps.db, { blockerId: blocker.id, blockedId: viewer.id });
    for (const hidden of [suspended, deleting, blocker]) {
      expect(await expectEnvelope(await offer(hidden.id, { auth: viewer.auth }), 'not_found')).toBe(
        missing,
      );
    }
    expect(await offerRows(viewer.id)).toHaveLength(0);
  });

  it('rate-limited', async () => {
    const viewer = await member();
    const target = await candidate();
    const windowStart = new Date(Math.floor(now().getTime() / MINUTE_MS) * MINUTE_MS);
    await insertRateCounter(testApp.deps.db, {
      key: `u:${viewer.id}:help:1m`,
      windowStart,
      count: HELP_WRITES_PER_MINUTE,
    });
    const response = await offer(target.id, { auth: viewer.auth });
    await expectEnvelope(response, 'rate_limited');
    const left = Math.ceil((windowStart.getTime() + MINUTE_MS - now().getTime()) / SECOND_MS);
    expect(response.headers.get('retry-after')).toBe(String(left));
    expect(await offerRows(viewer.id)).toHaveLength(0);
  });

  it('repeat is safe', async () => {
    // A repeat while the offer stands changes nothing.
    const viewer = await member();
    const target = await candidate();
    const first = await offered(target.id, viewer.auth);
    for (let call = 0; call < 2; call += 1) {
      expect(await offered(target.id, viewer.auth)).toEqual(first);
    }
    expect(await offerRows(viewer.id)).toHaveLength(1);
    expect(await chatRows()).toEqual(NONE);
    expect(await notices(viewer.id, target.id)).toHaveLength(1);
  });

  it('who can receive', async () => {
    const viewer = await member();
    const nobody = await member({ dmPolicy: 'everyone' });
    const optedOut = await candidate({ acceptsHelp: false });
    // A second fixture state, switched off.
    await testApp.deps.db.execute(
      sql`insert into state_rules (state, candidate_tools) values ('ZY', false)
          on conflict (state) do update set candidate_tools = false`,
    );
    const switchedOff = await candidate({}, 'ZY');
    flagsOf(testApp.deps).invalidate();
    for (const refused of [nobody, optedOut, switchedOff]) {
      await expectEnvelope(await offer(refused.id, { auth: viewer.auth }), 'help_not_available');
    }
    expect(await offerRows(viewer.id)).toHaveLength(0);
    // A public declarer and the owner of a claimed person with a candidacy get the offer.
    const publicDeclarer = await declarer();
    expect((await offered(publicDeclarer.id, viewer.auth)).offered).toBe(true);
    const claimed = await candidate();
    expect((await offered(claimed.id, viewer.auth)).offered).toBe(true);
  });

  it('with the default rows a candidate in DC receives the offer', async () => {
    const viewer = await member();
    const target = await candidate({}, 'DC');
    expect((await offered(target.id, viewer.auth)).offered).toBe(true);
    expect(await offerRow(viewer.id, target.id)).toBeDefined();
  });

  it('stands whoever may write to the candidate', async () => {
    for (const policy of ['everyone', 'following', 'none'] as const satisfies DmPolicy[]) {
      for (const follows of [true, false]) {
        const label = `${policy}, ${follows ? 'following' : 'not following'}`;
        const viewer = await member();
        const target = await candidate({ dmPolicy: policy });
        if (follows) {
          await insertFollow(testApp.deps.db, {
            followerId: target.id,
            targetType: 'user',
            targetId: viewer.id,
          });
        }
        const answer = await offered(target.id, viewer.auth);
        expect(answer, label).toEqual({ offered: true, conversationId: null });
        expect(await offerRow(viewer.id, target.id), label).toBeDefined();
        expect(await notices(viewer.id, target.id), label).toHaveLength(1);
      }
    }
    expect(await chatRows()).toEqual(NONE);
  });

  it('re-offering within 30 days sends no new notification', async () => {
    const viewer = await member();
    const target = await candidate();
    await offered(target.id, viewer.auth);
    expect((await withdraw(target.id, viewer.auth)).status).toBe(200);
    expect((await offered(target.id, viewer.auth)).offered).toBe(true);
    expect(await notices(viewer.id, target.id)).toHaveLength(1);
    expect(await chatRows()).toEqual(NONE);
    expect((await offerRow(viewer.id, target.id))?.withdrawnAt).toBeNull();
  });

  it('an offer 31 days after the last notice notifies again', async () => {
    const viewer = await member();
    const target = await candidate();
    await offered(target.id, viewer.auth);
    expect((await withdraw(target.id, viewer.auth)).status).toBe(200);
    await testApp.deps.db
      .update(helpOffers)
      .set({ notifiedAt: ago(31 * DAY_MS) })
      .where(and(eq(helpOffers.userId, viewer.id), eq(helpOffers.candidateUserId, target.id)));
    expect((await offered(target.id, viewer.auth)).offered).toBe(true);
    expect(await notices(viewer.id, target.id)).toHaveLength(2);
    expect(await chatRows()).toEqual(NONE);
    expect((await offerRow(viewer.id, target.id))?.notifiedAt?.toISOString()).toBe(
      now().toISOString(),
    );
  });

  it('the 21st offer in a day gets 429 daily_limit_reached', async () => {
    expect(LIMITS.helpOffersPerDay).toBe(20);
    const viewer = await member();
    const oldest = ago(23 * HOUR_MS);
    await priorOffers(viewer.id, LIMITS.helpOffersPerDay - 1, oldest);
    // The 20th is allowed.
    expect((await offered((await candidate()).id, viewer.auth)).offered).toBe(true);
    const target = await candidate();
    const response = await offer(target.id, { auth: viewer.auth });
    await expectEnvelope(response, 'daily_limit_reached');
    const left = Math.ceil((oldest.getTime() + DAY_MS - now().getTime()) / SECOND_MS);
    expect(response.headers.get('retry-after')).toBe(String(left));
    expect(await offerRow(viewer.id, target.id)).toBeUndefined();
  });

  it('a re-offer does not count again toward the 20', async () => {
    const viewer = await member();
    await priorOffers(viewer.id, LIMITS.helpOffersPerDay - 1, ago(HOUR_MS));
    const target = await candidate();
    await offered(target.id, viewer.auth);
    expect((await withdraw(target.id, viewer.auth)).status).toBe(200);
    // The re-offer adds no row and is not refused.
    expect((await offered(target.id, viewer.auth)).offered).toBe(true);
    expect(await offerRows(viewer.id)).toHaveLength(LIMITS.helpOffersPerDay);
    // A new candidate is the 21st.
    await expectEnvelope(
      await offer((await candidate()).id, { auth: viewer.auth }),
      'daily_limit_reached',
    );
  });

  it('a blocked pair gets 404 both ways', async () => {
    const viewer = await member();
    const target = await candidate();
    const missing = await expectEnvelope(
      await offer(UNKNOWN_ID, { auth: viewer.auth }),
      'not_found',
    );
    await insertBlock(testApp.deps.db, { blockerId: viewer.id, blockedId: target.id });
    expect(await expectEnvelope(await offer(target.id, { auth: viewer.auth }), 'not_found')).toBe(
      missing,
    );
    const other = await member();
    const blocking = await candidate();
    await insertBlock(testApp.deps.db, { blockerId: blocking.id, blockedId: other.id });
    await expectEnvelope(await offer(blocking.id, { auth: other.auth }), 'not_found');
    expect(await offerRows(viewer.id)).toHaveLength(0);
    expect(await offerRows(other.id)).toHaveLength(0);
  });

  it('offering to oneself gets 422', async () => {
    const self = await candidate();
    await expectEnvelope(await offer(self.id, { auth: self.auth }), 'help_not_available');
    expect(await offerRows(self.id)).toHaveLength(0);
  });

  it('stands while private messages are paused, and while they are encrypted', async () => {
    const target = await candidate();
    await turnOffDms();
    const first = await member();
    expect(await offered(target.id, first.auth)).toEqual({ offered: true, conversationId: null });
    await testApp.deps.db.execute(
      sql`update app_flags set enabled = true where key in ('dms_open', 'protected_chats')`,
    );
    const second = await member();
    expect(await offered(target.id, second.auth)).toEqual({ offered: true, conversationId: null });
    for (const one of [first, second]) {
      expect(await offerRow(one.id, target.id)).toBeDefined();
      expect(await notices(one.id, target.id)).toHaveLength(1);
    }
    expect(await chatRows()).toEqual(NONE);
  });

  it('leaves a chat of the two as it is, and says which one it is', async () => {
    for (const status of ['active', 'request', 'declined'] as const) {
      const viewer = await member();
      const target = await candidate();
      const chat = await insertConversation(testApp.deps.db, {
        users: [target.id, viewer.id],
        status,
        requestedBy: target.id,
        ...(status === 'declined' ? { declinedAt: ago(DAY_MS) } : {}),
      });
      const before = await chatRows();
      const { conversationId } = await offered(target.id, viewer.auth);
      expect(conversationId, status).toBe(status === 'declined' ? null : chat.id);
      expect(await pairRow(viewer.id, target.id), status).toMatchObject({ status });
      expect(await chatRows(), status).toEqual(before);
      expect(await offerRow(viewer.id, target.id), status).toBeDefined();
    }
  });

  it('enqueues no push job itself', async () => {
    const viewer = await member();
    const target = await candidate();
    await offered(target.id, viewer.auth);
    expect(await queuedJobs(testApp.deps.db, 'notify.push')).toEqual([]);
  });

  it('the notice payload holds the two user ids only', async () => {
    const viewer = await member();
    const target = await candidate();
    await offered(target.id, viewer.auth);
    const jobs = await queuedJobs(testApp.deps.db, 'notify.event');
    expect(jobs.map((job) => job.data)).toEqual([
      { event: 'help_offer', userId: viewer.id, candidateUserId: target.id },
    ]);
  });

  it('outside links open outside', async () => {
    // An unclaimed person's stored Donate and Volunteer links are not served.
    const person = await insertPerson(testApp.deps.db, {
      donateUrl: 'https://donate.example.test/fixture',
      volunteerUrl: 'https://volunteer.example.test/fixture',
    });
    const response = await testApp.request.get(`/v1/people/${person.id}`);
    expect(response.status).toBe(200);
    const detail = PersonDetailSchema.parse(await response.json());
    expect(detail.donateUrl).toBeNull();
    expect(detail.volunteerUrl).toBeNull();
  });
});
