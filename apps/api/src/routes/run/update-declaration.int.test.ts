import { declarations } from '@citizenrun/db';
import {
  insertDeclaration,
  insertOffice,
  insertRateCounter,
  insertUser,
} from '@citizenrun/db/testing';
import {
  DeclarationDetailSchema,
  ERROR_CODES,
  ErrorEnvelopeSchema,
  JOB_PAYLOADS,
} from '@citizenrun/shared';
import type { DeclarationDetail, ErrorCode } from '@citizenrun/shared';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { signIn } from '../../testing/auth.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { queuedJobs } from '../../testing/jobs.ts';
import type { TestRequestOptions, TestResponse } from '../../testing/request.ts';
import {
  electionIdOf,
  insertBallotShape,
} from '../../services/run/__fixtures__/ballot-shapes.fixtures.ts';

// E-RUN-04: TEST-api-RUN for PATCH /v1/declarations/:id (CTL-41, CTL-47). The first
// public toggle sets announced_at once and sends one notify.event in the same transaction.
const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const UNKNOWN_ID = '00000000-0000-7000-8000-00000000ffff';
// run_write: 30 a minute per user.
const RUN_WRITES_PER_MINUTE = 30;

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

/** A finished user `ageMs` old at the clock's time, signed in by bearer unless told otherwise. */
async function user(
  ageMs: number = 30 * DAY_MS,
  overrides: Parameters<typeof insertUser>[1] = {},
  kind: 'bearer' | 'cookie' = 'bearer',
) {
  const createdAt = new Date(now().getTime() - ageMs);
  const row = await insertUser(testApp.deps.db, {
    createdAt,
    onboardedAt: createdAt,
    ...overrides,
  });
  return { userId: row.id, auth: await signIn(testApp.deps.db, row, kind) };
}

/** A user and an open private declaration of theirs on a plain office. */
async function owned(ageMs: number = 30 * DAY_MS, kind: 'bearer' | 'cookie' = 'bearer') {
  const owner = await user(ageMs, {}, kind);
  const row = await insertDeclaration(testApp.deps.db, { userId: owner.userId });
  return { ...owner, row };
}

function patch(id: string, options: TestRequestOptions = {}): Promise<TestResponse> {
  return testApp.request.patch(`/v1/declarations/${id}`, options);
}

async function detailOf(response: TestResponse): Promise<DeclarationDetail> {
  expect(response.status).toBe(200);
  return DeclarationDetailSchema.parse(await response.json());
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

/** The data of every queued notify.event job, oldest first. */
async function notifyEvents(): Promise<unknown[]> {
  return (await queuedJobs(testApp.deps.db, 'notify.event')).map((job) => job.data);
}

async function stored(id: string) {
  const [row] = await testApp.deps.db.select().from(declarations).where(eq(declarations.id, id));
  if (row === undefined) {
    throw new Error('The declaration is gone.');
  }
  return row;
}

describe('PATCH /v1/declarations/:id', () => {
  it('ok', async () => {
    const { auth, row } = await owned();
    const body = await detailOf(await patch(row.id, { auth, body: { nameInAlerts: true } }));
    expect(body.declaration.id).toBe(row.id);
    expect(body.declaration.nameInAlerts).toBe(true);
  });

  it('rejects invalid input', async () => {
    const { auth, row } = await owned();
    await expectEnvelope(await patch(row.id, { auth, body: {} }), 'invalid_request');
    const badPath = await expectEnvelope(
      await patch('not-a-uuid', { auth, body: { filed: true } }),
      'invalid_request',
    );
    expect(badPath.error.fields).toHaveProperty('id');
    for (const value of [-1, 1_000_001]) {
      const body = await expectEnvelope(
        await patch(row.id, { auth, body: { petitionCollected: value } }),
        'invalid_request',
      );
      expect(body.error.fields).toEqual({ petitionCollected: 'out_of_range' });
    }
    const many = Object.fromEntries(
      Array.from({ length: 31 }, (_, index) => [`step_${String(index)}`, true]),
    );
    const tooMany = await expectEnvelope(
      await patch(row.id, { auth, body: { steps: many } }),
      'invalid_request',
    );
    expect(tooMany.error.fields).toEqual({ steps: 'too_many' });
    const badKey = await expectEnvelope(
      await patch(row.id, { auth, body: { steps: { X: true } } }),
      'invalid_request',
    );
    expect(Object.keys(badKey.error.fields).some((key) => key.startsWith('steps'))).toBe(true);
    const badType = await expectEnvelope(
      await patch(row.id, { auth, body: { isPublic: 'yes' } }),
      'invalid_request',
    );
    expect(badType.error.fields).toEqual({ isPublic: 'invalid_type' });
    expect(await stored(row.id)).toEqual(row);
  });

  it('envelope on every error', async () => {
    await expectEnvelope(await patch(UNKNOWN_ID, { body: { filed: true } }), 'unauthenticated');
    const { auth, userId, row } = await owned();
    await expectEnvelope(await patch(row.id, { auth, body: {} }), 'invalid_request');
    await expectEnvelope(await patch(UNKNOWN_ID, { auth, body: { filed: true } }), 'not_found');
    const ended = await insertDeclaration(testApp.deps.db, { userId, endedAt: now() });
    await expectEnvelope(
      await patch(ended.id, { auth, body: { filed: true } }),
      'declaration_ended',
    );
    const hidden = await insertDeclaration(testApp.deps.db, { userId, hiddenAt: now() });
    await expectEnvelope(
      await patch(hidden.id, { auth, body: { isPublic: true } }),
      'declaration_hidden',
    );
  });

  it('requires a session', async () => {
    const { row } = await owned();
    await expectEnvelope(await patch(row.id, { body: { filed: true } }), 'unauthenticated');
    const other = await insertUser(testApp.deps.db);
    const expired = await signIn(testApp.deps.db, other, 'bearer', {
      authenticatedAt: new Date(now().getTime() - 100 * DAY_MS),
      expiresAt: new Date(now().getTime() - MINUTE_MS),
    });
    await expectEnvelope(
      await patch(row.id, { auth: expired, body: { filed: true } }),
      'unauthenticated',
    );
    expect(await stored(row.id)).toEqual(row);
  });

  it('needs finished onboarding', async () => {
    const owner = await user(30 * DAY_MS, { onboardingStep: 'issues', onboardedAt: null });
    const row = await insertDeclaration(testApp.deps.db, { userId: owner.userId });
    await expectEnvelope(
      await patch(row.id, { auth: owner.auth, body: { filed: true } }),
      'onboarding_incomplete',
    );
    expect(await stored(row.id)).toEqual(row);
  });

  it('checks origin on cookie writes', async () => {
    const { auth, row } = await owned(30 * DAY_MS, 'cookie');
    const body = { filed: true };
    await expectEnvelope(await patch(row.id, { auth, body, origin: null }), 'origin_rejected');
    await expectEnvelope(
      await patch(row.id, { auth, body, origin: 'https://evil.example.test' }),
      'origin_rejected',
    );
    await expectEnvelope(
      await patch(row.id, { auth, body, client: 'ios/1.4.0' }),
      'origin_rejected',
    );
    expect(await stored(row.id)).toEqual(row);
    expect((await patch(row.id, { auth, body })).status).toBe(200);
    const bearer = await owned();
    expect((await patch(bearer.row.id, { auth: bearer.auth, body, origin: null })).status).toBe(
      200,
    );
  });

  it('suspended accounts cannot write', async () => {
    const owner = await user(30 * DAY_MS, {
      status: 'suspended',
      suspendedAt: now(),
      suspendedReason: 'other',
    });
    const row = await insertDeclaration(testApp.deps.db, { userId: owner.userId });
    await expectEnvelope(
      await patch(row.id, { auth: owner.auth, body: { filed: true } }),
      'account_suspended',
    );
    expect(await stored(row.id)).toEqual(row);
    expect(
      (await testApp.request.get(`/v1/declarations/${row.id}`, { auth: owner.auth })).status,
    ).toBe(200);
  });

  it('acts only on own resources', async () => {
    const { row } = await owned();
    const other = await user();
    await expectEnvelope(
      await patch(row.id, { auth: other.auth, body: { isPublic: true, filed: true } }),
      'not_found',
    );
    expect(await stored(row.id)).toEqual(row);
  });

  it('rate-limited', async () => {
    const { userId, auth, row } = await owned();
    const windowStart = new Date(Math.floor(now().getTime() / MINUTE_MS) * MINUTE_MS);
    await insertRateCounter(testApp.deps.db, {
      key: `u:${userId}:run:1m`,
      windowStart,
      count: RUN_WRITES_PER_MINUTE,
    });
    const response = await patch(row.id, { auth, body: { filed: true } });
    await expectEnvelope(response, 'rate_limited');
    const left = Math.ceil((windowStart.getTime() + MINUTE_MS - now().getTime()) / SECOND_MS);
    expect(response.headers.get('retry-after')).toBe(String(left));
    expect(await stored(row.id)).toEqual(row);
  });

  it('repeat is safe', async () => {
    const { auth, row } = await owned();
    const first = await detailOf(await patch(row.id, { auth, body: { isPublic: true } }));
    const afterFirst = await stored(row.id);
    testApp.deps.clock.advance(MINUTE_MS);
    const second = await detailOf(await patch(row.id, { auth, body: { isPublic: true } }));
    expect(second.declaration).toEqual(first.declaration);
    expect(await stored(row.id)).toEqual(afterFirst);
    expect(await notifyEvents()).toEqual([{ event: 'public_declaration', declarationId: row.id }]);
  });

  it('toggling public twice notifies once', async () => {
    const { auth, row } = await owned();
    const announced = now();
    const first = await detailOf(await patch(row.id, { auth, body: { isPublic: true } }));
    expect(first.declaration.isPublic).toBe(true);
    expect(first.declaration.announcedAt).toBe(announced.toISOString());
    const jobs = await notifyEvents();
    expect(jobs).toEqual([{ event: 'public_declaration', declarationId: row.id }]);
    expect(JOB_PAYLOADS['notify.event'].safeParse(jobs[0]).success).toBe(true);
    testApp.deps.clock.advance(MINUTE_MS);
    const off = await detailOf(await patch(row.id, { auth, body: { isPublic: false } }));
    expect(off.declaration.isPublic).toBe(false);
    const on = await detailOf(await patch(row.id, { auth, body: { isPublic: true } }));
    expect(on.declaration.announcedAt).toBe(announced.toISOString());
    const after = await stored(row.id);
    expect(after.isPublic).toBe(true);
    expect(after.announcedAt?.toISOString()).toBe(announced.toISOString());
    expect(await notifyEvents()).toEqual(jobs);
  });

  it('a fourth public declaration is refused', async () => {
    const { userId, auth, row } = await owned();
    for (let index = 0; index < 3; index += 1) {
      await insertDeclaration(testApp.deps.db, { userId, public: true });
    }
    await insertDeclaration(testApp.deps.db, { userId, public: true, endedAt: now() });
    await expectEnvelope(await patch(row.id, { auth, body: { isPublic: true } }), 'public_limit');
    expect(await stored(row.id)).toEqual(row);
  });

  it('a new account cannot go public', async () => {
    const young = await owned(2 * HOUR_MS);
    await expectEnvelope(
      await patch(young.row.id, { auth: young.auth, body: { isPublic: true } }),
      'account_too_new',
    );
    expect((await stored(young.row.id)).isPublic).toBe(false);
    const day = await owned(25 * HOUR_MS);
    const body = await detailOf(
      await patch(day.row.id, { auth: day.auth, body: { isPublic: true } }),
    );
    expect(body.declaration.isPublic).toBe(true);
  });

  it('a hidden declaration cannot go public', async () => {
    const owner = await user();
    const row = await insertDeclaration(testApp.deps.db, { userId: owner.userId, hiddenAt: now() });
    await expectEnvelope(
      await patch(row.id, { auth: owner.auth, body: { isPublic: true } }),
      'declaration_hidden',
    );
    expect(await stored(row.id)).toEqual(row);
  });

  it('an ended declaration cannot change', async () => {
    const owner = await user();
    const row = await insertDeclaration(testApp.deps.db, { userId: owner.userId, endedAt: now() });
    await expectEnvelope(
      await patch(row.id, { auth: owner.auth, body: { nameInAlerts: true } }),
      'declaration_ended',
    );
    expect(await stored(row.id)).toEqual(row);
  });

  it('changing the ballot line moves the election', async () => {
    const shape = await insertBallotShape(testApp.deps.db, 'PARTY_PRIMARIES', testApp.deps.clock);
    const owner = await user();
    const row = await insertDeclaration(testApp.deps.db, {
      userId: owner.userId,
      officeId: shape.officeId,
    });
    const party = await detailOf(
      await patch(row.id, { auth: owner.auth, body: { ballotLine: 'party:democratic' } }),
    );
    expect(party.declaration.ballotLine).toBe('party:democratic');
    expect((await stored(row.id)).electionId).toBe(electionIdOf(shape, 'dem1'));
    const independent = await detailOf(
      await patch(row.id, { auth: owner.auth, body: { ballotLine: 'independent' } }),
    );
    expect(independent.declaration.electionId).toBe(electionIdOf(shape, 'general'));
    expect((await stored(row.id)).electionId).toBe(electionIdOf(shape, 'general'));
    expect(independent.plan.track?.track).toBe('independent');
  });

  it('an invalid line changes nothing', async () => {
    const shape = await insertBallotShape(testApp.deps.db, 'PARTY_PRIMARIES', testApp.deps.clock);
    const owner = await user();
    const row = await insertDeclaration(testApp.deps.db, {
      userId: owner.userId,
      officeId: shape.officeId,
    });
    await expectEnvelope(
      await patch(row.id, {
        auth: owner.auth,
        body: { isPublic: true, ballotLine: 'party:green' },
      }),
      'ballot_line_invalid',
    );
    const after = await stored(row.id);
    expect(after.isPublic).toBe(false);
    expect(after.announcedAt).toBeNull();
    expect(after.ballotLine).toBeNull();
    expect(after).toEqual(row);
    expect(await notifyEvents()).toEqual([]);
  });

  it('steps', async () => {
    const { auth, row } = await owned();
    const unknown = await expectEnvelope(
      await patch(row.id, {
        auth,
        body: { steps: { check_eligibility: true, run_marathon: true } },
      }),
      'invalid_request',
    );
    expect(unknown.error.fields).toEqual({ 'steps.run_marathon': 'invalid_value' });
    expect(await stored(row.id)).toEqual(row);

    const done = await detailOf(
      await patch(row.id, { auth, body: { steps: { check_eligibility: true } } }),
    );
    const step = done.plan.steps.find((item) => item.id === 'check_eligibility');
    expect(step?.done).toBe(true);
    expect(step?.doneAt).toBe(now().toISOString());
    expect(done.declaration.stepsDone).toBe(1);
    expect((await stored(row.id)).planState).toEqual({
      steps: { check_eligibility: { done: true, done_at: now().toISOString() } },
    });

    testApp.deps.clock.advance(MINUTE_MS);
    const undone = await detailOf(
      await patch(row.id, { auth, body: { steps: { check_eligibility: false } } }),
    );
    expect(undone.plan.steps.find((item) => item.id === 'check_eligibility')).toMatchObject({
      done: false,
      doneAt: null,
    });
    expect(undone.declaration.stepsDone).toBe(0);
    expect((await stored(row.id)).planState).toEqual({
      steps: { check_eligibility: { done: false, done_at: null } },
    });
  });

  it('petition tracker', async () => {
    const { auth, row } = await owned();
    const set = await detailOf(await patch(row.id, { auth, body: { petitionCollected: 120 } }));
    expect(set.declaration.petition).toEqual({ collected: 120, updatedAt: now().toISOString() });
    expect(set.plan.petition.collected).toBe(120);
    expect((await stored(row.id)).planState).toEqual({
      petition: { collected: 120, updated_at: now().toISOString() },
    });
    const cleared = await detailOf(
      await patch(row.id, { auth, body: { petitionCollected: null } }),
    );
    expect(cleared.declaration.petition).toBeNull();
    expect((await stored(row.id)).planState).toEqual({ petition: null });
  });

  it('filed and alerts', async () => {
    const { auth, row } = await owned();
    const body = await detailOf(
      await patch(row.id, { auth, body: { filed: true, nameInAlerts: true } }),
    );
    expect(body.declaration.filed).toBe(true);
    expect(body.plan.filed).toBe(true);
    expect(body.declaration.nameInAlerts).toBe(true);
    const after = await stored(row.id);
    expect(after.nameInAlerts).toBe(true);
    expect(after.planState).toEqual({ filed: true });
    // An omitted key leaves its value; false is a value.
    const unfiled = await detailOf(await patch(row.id, { auth, body: { filed: false } }));
    expect(unfiled.declaration.filed).toBe(false);
    expect(unfiled.declaration.nameInAlerts).toBe(true);
  });

  it('a line on a plain office and the steps of the new line together', async () => {
    const office = await insertOffice(testApp.deps.db);
    const owner = await user();
    const row = await insertDeclaration(testApp.deps.db, {
      userId: owner.userId,
      officeId: office.id,
    });
    // choose_ballot_line exists only on a partisan office: refused here.
    const refused = await expectEnvelope(
      await patch(row.id, { auth: owner.auth, body: { steps: { choose_ballot_line: true } } }),
      'invalid_request',
    );
    expect(refused.error.fields).toEqual({ 'steps.choose_ballot_line': 'invalid_value' });
  });
});
