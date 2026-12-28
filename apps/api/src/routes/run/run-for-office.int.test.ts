import { appEvents, declarations, elections } from '@citizenrun/db';
import {
  idAt,
  insertDeclaration,
  insertOffice,
  insertRateCounter,
  insertUser,
  registerScanValue,
  saveExchange,
} from '@citizenrun/db/testing';
import {
  DeclarationDetailSchema,
  ERROR_CODES,
  ErrorEnvelopeSchema,
  LIMITS,
  PublicDeclarationViewPageSchema,
} from '@citizenrun/shared';
import type { DeclarationDetail, ErrorCode } from '@citizenrun/shared';
import { marker } from '@citizenrun/shared/testing';
import { and, eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { signIn } from '../../testing/auth.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import type { TestAuth, TestRequestOptions, TestResponse } from '../../testing/request.ts';
import {
  electionIdOf,
  insertBallotShape,
} from '../../services/run/__fixtures__/ballot-shapes.fixtures.ts';

// E-RUN-01: TEST-api-RUN and TEST-rate-limits for POST /v1/offices/:id/run.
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

function run(officeId: string, options: TestRequestOptions = {}): Promise<TestResponse> {
  return testApp.request.post(`/v1/offices/${officeId}/run`, options);
}

/** Runs for a new office and drops it again: a tap that leaves nothing open. */
async function runAndDrop(auth: TestAuth): Promise<string> {
  const office = await insertOffice(testApp.deps.db);
  const response = await run(office.id, { auth });
  expect(response.status).toBe(201);
  const { id } = (await detailOf(response)).declaration;
  await drop(id, auth);
  return id;
}

async function drop(id: string, auth: TestAuth): Promise<void> {
  expect((await testApp.request.delete(`/v1/declarations/${id}`, { auth })).status).toBe(204);
}

/** `count` open declarations of the user, the first `publicOnes` of them public. */
async function openRuns(userId: string, count: number, publicOnes = 0): Promise<string[]> {
  const ids: string[] = [];
  for (let index = 0; index < count; index += 1) {
    const row = await insertDeclaration(testApp.deps.db, { userId, public: index < publicOnes });
    ids.push(row.id);
  }
  return ids;
}

async function openIds(userId: string): Promise<string[]> {
  return (await rowsOf(userId)).filter((row) => row.endedAt === null).map((row) => row.id);
}

async function detailOf(response: TestResponse): Promise<DeclarationDetail> {
  return DeclarationDetailSchema.parse(await response.json());
}

async function expectEnvelope(response: TestResponse, code: ErrorCode, text?: string) {
  expect(response.status).toBe(ERROR_CODES[code].status);
  expect(response.headers.get('x-request-id')).toMatch(UUID_PATTERN);
  expect(response.headers.get('cache-control')).toBe('no-store');
  const body = ErrorEnvelopeSchema.strict().parse(JSON.parse(text ?? (await response.text())));
  expect(body.error.code).toBe(code);
  expect(body.error.message).toBe(ERROR_CODES[code].message);
  return body;
}

async function rowsOf(userId: string, officeId?: string) {
  return testApp.deps.db
    .select()
    .from(declarations)
    .where(
      officeId === undefined
        ? eq(declarations.userId, userId)
        : and(eq(declarations.userId, userId), eq(declarations.officeId, officeId)),
    );
}

async function runTaps(userId: string) {
  return testApp.deps.db
    .select()
    .from(appEvents)
    .where(and(eq(appEvents.userId, userId), eq(appEvents.name, 'run_tap')));
}

describe('POST /v1/offices/:id/run', () => {
  it('ok', async () => {
    const office = await insertOffice(testApp.deps.db);
    const response = await run(office.id, { auth: (await user()).auth });
    expect(response.status).toBe(201);
    const detail = await detailOf(response);
    expect(detail.declaration.office.id).toBe(office.id);
    expect(detail.plan.declarationId).toBe(detail.declaration.id);
  });

  it('rejects invalid input', async () => {
    const { userId, auth } = await user();
    const office = await insertOffice(testApp.deps.db);
    const badPath = await expectEnvelope(await run('not-a-uuid', { auth }), 'invalid_request');
    expect(badPath.error.fields).toHaveProperty('id');
    const badCase = await expectEnvelope(
      await run(office.id, { auth, body: { ballotLine: 'Party:Dem' } }),
      'invalid_request',
    );
    expect(badCase.error.fields).toEqual({ ballotLine: 'invalid_format' });
    const badType = await expectEnvelope(
      await run(office.id, { auth, body: { ballotLine: 7 } }),
      'invalid_request',
    );
    expect(badType.error.fields).toEqual({ ballotLine: 'invalid_type' });
    expect(await rowsOf(userId)).toHaveLength(0);
    // An unknown key is dropped and never stored.
    const extra = await run(office.id, { auth, body: { legalName: 'Fixture Name' } });
    expect(extra.status).toBe(201);
    const [row] = await rowsOf(userId);
    expect(JSON.stringify(row)).not.toContain('Fixture Name');
  });

  it('envelope on every error', async () => {
    await expectEnvelope(await run(UNKNOWN_ID), 'unauthenticated');
    const { auth } = await user();
    await expectEnvelope(await run('not-a-uuid', { auth }), 'invalid_request');
    await expectEnvelope(await run(UNKNOWN_ID, { auth }), 'not_found');
    const retired = await insertOffice(testApp.deps.db, { retiredAt: now() });
    await expectEnvelope(await run(retired.id, { auth }), 'office_retired');
    const placeholder = await insertOffice(testApp.deps.db, { placeholder: true });
    await expectEnvelope(await run(placeholder.id, { auth }), 'office_not_runnable');
    const shape = await insertBallotShape(testApp.deps.db, 'PARTY_PRIMARIES', testApp.deps.clock);
    await expectEnvelope(
      await run(shape.officeId, { auth, body: { ballotLine: 'party:green' } }),
      'ballot_line_invalid',
    );
  });

  it('requires a session', async () => {
    const office = await insertOffice(testApp.deps.db);
    await expectEnvelope(await run(office.id), 'unauthenticated');
    const row = await insertUser(testApp.deps.db);
    const expired = await signIn(testApp.deps.db, row, 'bearer', {
      authenticatedAt: new Date(now().getTime() - 100 * DAY_MS),
      expiresAt: new Date(now().getTime() - MINUTE_MS),
    });
    await expectEnvelope(await run(office.id, { auth: expired }), 'unauthenticated');
    expect(await rowsOf(row.id)).toHaveLength(0);
  });

  it('needs finished onboarding', async () => {
    const office = await insertOffice(testApp.deps.db);
    const { userId, auth } = await user(30 * DAY_MS, {
      onboardingStep: 'issues',
      onboardedAt: null,
    });
    await expectEnvelope(await run(office.id, { auth }), 'onboarding_incomplete');
    expect(await rowsOf(userId)).toHaveLength(0);
    expect(await runTaps(userId)).toHaveLength(0);
  });

  it('checks origin on cookie writes', async () => {
    const office = await insertOffice(testApp.deps.db);
    const { userId, auth } = await user(30 * DAY_MS, {}, 'cookie');
    const path = `/v1/offices/${office.id}/run`;
    const noOrigin = await run(office.id, { auth, origin: null });
    const text = await noOrigin.text();
    await saveExchange('run-cookie-write-without-origin', { method: 'POST', path }, noOrigin, text);
    await expectEnvelope(noOrigin, 'origin_rejected', text);
    await expectEnvelope(
      await run(office.id, { auth, origin: 'https://evil.example.test' }),
      'origin_rejected',
    );
    await expectEnvelope(await run(office.id, { auth, client: 'ios/1.4.0' }), 'origin_rejected');
    expect(await rowsOf(userId)).toHaveLength(0);
    expect((await run(office.id, { auth })).status).toBe(201);
    const bearer = await user();
    expect((await run(office.id, { auth: bearer.auth, origin: null })).status).toBe(201);
  });

  it('suspended accounts cannot write', async () => {
    const office = await insertOffice(testApp.deps.db);
    const { userId, auth } = await user(30 * DAY_MS, {
      status: 'suspended',
      suspendedAt: now(),
      suspendedReason: 'other',
    });
    await expectEnvelope(await run(office.id, { auth }), 'account_suspended');
    expect(await rowsOf(userId)).toHaveLength(0);
    expect((await testApp.request.get('/v1/me/declarations', { auth })).status).toBe(200);
  });

  it('hides what the viewer may not see', async () => {
    const { auth } = await user();
    await expectEnvelope(await run(UNKNOWN_ID, { auth }), 'not_found');
  });

  it('rate-limited', async () => {
    const office = await insertOffice(testApp.deps.db);
    const { userId, auth } = await user();
    const windowStart = new Date(Math.floor(now().getTime() / MINUTE_MS) * MINUTE_MS);
    await insertRateCounter(testApp.deps.db, {
      key: `u:${userId}:run:1m`,
      windowStart,
      count: RUN_WRITES_PER_MINUTE,
    });
    const response = await run(office.id, { auth });
    await expectEnvelope(response, 'rate_limited');
    const left = Math.ceil((windowStart.getTime() + MINUTE_MS - now().getTime()) / SECOND_MS);
    expect(response.headers.get('retry-after')).toBe(String(left));
    expect(await rowsOf(userId)).toHaveLength(0);
  });

  it('repeat is safe', async () => {
    const office = await insertOffice(testApp.deps.db);
    const { userId, auth } = await user();
    const first = await run(office.id, { auth });
    expect(first.status).toBe(201);
    const second = await run(office.id, { auth });
    expect(second.status).toBe(200);
    expect((await detailOf(second)).declaration.id).toBe((await detailOf(first)).declaration.id);
    expect(await rowsOf(userId, office.id)).toHaveLength(1);
  });

  it('creates a private declaration', async () => {
    const office = await insertOffice(testApp.deps.db);
    const { userId, auth } = await user();
    const response = await run(office.id, { auth });
    expect(response.status).toBe(201);
    const { declaration } = await detailOf(response);
    expect(declaration.isPublic).toBe(false);
    expect(declaration.endedAt).toBeNull();
    expect(declaration.ballotLine).toBeNull();
    expect(declaration.announcedAt).toBeNull();
    expect(declaration.nameInAlerts).toBe(false);
    expect(declaration.createdAt).toBe(now().toISOString());
    const taps = await runTaps(userId);
    expect(taps).toHaveLength(1);
    expect(taps[0]?.props).toEqual({ created: true });
    expect(taps[0]?.platform).toBe('ios');
  });

  it('a repeat returns the open declaration', async () => {
    const shape = await insertBallotShape(testApp.deps.db, 'PARTY_PRIMARIES', testApp.deps.clock);
    const { userId, auth } = await user();
    const first = await detailOf(await run(shape.officeId, { auth }));
    const again = await run(shape.officeId, { auth, body: { ballotLine: 'independent' } });
    expect(again.status).toBe(200);
    const { declaration } = await detailOf(again);
    expect(declaration.id).toBe(first.declaration.id);
    expect(declaration.ballotLine).toBeNull();
    const taps = await runTaps(userId);
    expect(taps.map((tap) => tap.props)).toEqual([{ created: true }, { created: false }]);
  });

  it('two concurrent taps make one row', async () => {
    const office = await insertOffice(testApp.deps.db);
    const { userId, auth } = await user();
    const responses = await Promise.all([run(office.id, { auth }), run(office.id, { auth })]);
    expect(responses.map((response) => response.status).sort()).toEqual([200, 201]);
    const ids = await Promise.all(
      responses.map(async (response) => (await detailOf(response)).declaration.id),
    );
    expect(ids[0]).toBe(ids[1]);
    expect(await rowsOf(userId, office.id)).toHaveLength(1);
  });

  it('a placeholder office cannot be run', async () => {
    const office = await insertOffice(testApp.deps.db, { placeholder: true });
    const { userId, auth } = await user();
    await expectEnvelope(await run(office.id, { auth }), 'office_not_runnable');
    expect(await rowsOf(userId)).toHaveLength(0);
  });

  it('a retired office', async () => {
    const office = await insertOffice(testApp.deps.db, { retiredAt: now() });
    const { userId, auth } = await user();
    await insertDeclaration(testApp.deps.db, { userId, officeId: office.id });
    // Checked before the open-declaration branch: the open row is not returned.
    await expectEnvelope(await run(office.id, { auth }), 'office_retired');
    expect(await runTaps(userId)).toHaveLength(0);
  });

  it('run before filing opens', async () => {
    const shape = await insertBallotShape(testApp.deps.db, 'PARTY_PRIMARIES', testApp.deps.clock);
    const { auth } = await user();
    const response = await run(shape.officeId, {
      auth,
      body: { ballotLine: 'party:democratic' },
    });
    expect(response.status).toBe(201);
    expect((await detailOf(response)).plan.phase).toBe('not_open_yet');
  });

  it('a party line selects its primary', async () => {
    const shape = await insertBallotShape(testApp.deps.db, 'PARTY_PRIMARIES', testApp.deps.clock);
    const { auth } = await user();
    const response = await run(shape.officeId, {
      auth,
      body: { ballotLine: 'party:democratic' },
    });
    expect(response.status).toBe(201);
    const { declaration, plan } = await detailOf(response);
    const primary = electionIdOf(shape, 'dem1');
    expect(plan.election?.id).toBe(primary);
    expect(plan.track?.track).toBe('party_primary');
    expect(declaration.electionId).toBe(primary);
    expect(declaration.ballotLine).toBe('party:democratic');
  });

  it('a line the office cannot take', async () => {
    const partisan = await insertBallotShape(
      testApp.deps.db,
      'PARTY_PRIMARIES',
      testApp.deps.clock,
    );
    const nonpartisan = await insertBallotShape(
      testApp.deps.db,
      'NONPARTISAN_WITH_INCUMBENT',
      testApp.deps.clock,
    );
    const { userId, auth } = await user();
    await expectEnvelope(
      await run(partisan.officeId, { auth, body: { ballotLine: 'party:green' } }),
      'ballot_line_invalid',
    );
    await expectEnvelope(
      await run(nonpartisan.officeId, { auth, body: { ballotLine: 'independent' } }),
      'ballot_line_invalid',
    );
    expect(await rowsOf(userId)).toHaveLength(0);
    expect(await runTaps(userId)).toHaveLength(0);
  });

  it('the sixth Run of a new account in a day', async () => {
    const young = await user(6 * DAY_MS);
    const first = now();
    for (let tap = 0; tap < LIMITS.runTapsPerDayNew; tap += 1) {
      await runAndDrop(young.auth);
      testApp.deps.clock.advance(MINUTE_MS);
    }
    const sixth = await insertOffice(testApp.deps.db);
    const response = await run(sixth.id, { auth: young.auth });
    await expectEnvelope(response, 'daily_limit_reached');
    const sinceFirst = (now().getTime() - first.getTime()) / SECOND_MS;
    const retryAfter = Number(response.headers.get('retry-after'));
    expect(Math.abs(retryAfter - (DAY_MS / SECOND_MS - sinceFirst))).toBeLessThanOrEqual(2);
    expect(await rowsOf(young.userId, sixth.id)).toHaveLength(0);
    expect(await rowsOf(young.userId)).toHaveLength(LIMITS.runTapsPerDayNew);

    const settled = await user(8 * DAY_MS);
    for (let tap = 0; tap <= LIMITS.runTapsPerDayNew; tap += 1) {
      await runAndDrop(settled.auth);
    }
  });

  it('a withdrawn declaration still counts', async () => {
    const { userId, auth } = await user(3 * DAY_MS);
    for (let tap = 0; tap < LIMITS.runTapsPerDayNew; tap += 1) {
      await runAndDrop(auth);
    }
    const sixth = await insertOffice(testApp.deps.db);
    await expectEnvelope(await run(sixth.id, { auth }), 'daily_limit_reached');
    expect(await rowsOf(userId)).toHaveLength(LIMITS.runTapsPerDayNew);
  });

  it('taps older than a day do not count', async () => {
    const { userId, auth } = await user(3 * DAY_MS);
    const old = new Date(now().getTime() - 25 * HOUR_MS);
    for (let index = 0; index < LIMITS.runTapsPerDayNew; index += 1) {
      await insertDeclaration(testApp.deps.db, {
        userId,
        id: idAt(old),
        createdAt: old,
        endedAt: old,
      });
    }
    const office = await insertOffice(testApp.deps.db);
    expect((await run(office.id, { auth })).status).toBe(201);
  });

  it('a new Run after withdrawing makes a new row', async () => {
    const office = await insertOffice(testApp.deps.db);
    const { userId, auth } = await user();
    const first = await detailOf(await run(office.id, { auth }));
    expect(
      (await testApp.request.delete(`/v1/declarations/${first.declaration.id}`, { auth })).status,
    ).toBe(204);
    const second = await run(office.id, { auth });
    expect(second.status).toBe(201);
    expect((await detailOf(second)).declaration.id).not.toBe(first.declaration.id);
    const rows = await rowsOf(userId, office.id);
    expect(rows).toHaveLength(2);
    expect(rows.filter((row) => row.endedAt !== null)).toHaveLength(1);
  });

  it('the ballot line goes nowhere else', async () => {
    const shape = await insertBallotShape(testApp.deps.db, 'PARTY_PRIMARIES', testApp.deps.clock);
    const party = marker().toLowerCase();
    // The always-on scan looks for the lower-case form too.
    registerScanValue(party);
    await testApp.deps.db
      .update(elections)
      .set({ party })
      .where(eq(elections.id, electionIdOf(shape, 'dem1')));
    const { userId, auth } = await user();
    const response = await run(shape.officeId, { auth, body: { ballotLine: `party:${party}` } });
    expect(response.status).toBe(201);
    expect((await detailOf(response)).declaration.ballotLine).toBe(`party:${party}`);
    const taps = await runTaps(userId);
    expect(taps.map((tap) => tap.props)).toEqual([{ created: true }]);
    for (const line of testApp.logs) {
      expect(line.raw).not.toContain(party);
    }
  });
});

describe('three offices at a time', () => {
  it('the third passes, the fourth is refused and counts as no tap', async () => {
    const { userId, auth } = await user(3 * DAY_MS);
    // Two older ones, private and public alike.
    await openRuns(userId, LIMITS.openRunsAtOnce - 1, 1);
    const third = await insertOffice(testApp.deps.db);
    expect((await run(third.id, { auth })).status).toBe(201);
    const before = await runTaps(userId);

    const fourth = await insertOffice(testApp.deps.db);
    const path = `/v1/offices/${fourth.id}/run`;
    const refused = await run(fourth.id, { auth });
    const text = await refused.text();
    await saveExchange('run-fourth-office', { method: 'POST', path }, refused, text);
    await expectEnvelope(refused, 'run_limit_reached', text);
    expect(await rowsOf(userId)).toHaveLength(LIMITS.openRunsAtOnce);
    expect(await runTaps(userId)).toEqual(before);
    // An office one runs for answers its plan as before.
    expect((await run(third.id, { auth })).status).toBe(200);
  });

  it('a dropped run makes room', async () => {
    const { userId, auth } = await user();
    const [first] = await openRuns(userId, LIMITS.openRunsAtOnce);
    const office = await insertOffice(testApp.deps.db);
    await expectEnvelope(await run(office.id, { auth }), 'run_limit_reached');
    await drop(first ?? '', auth);
    expect((await run(office.id, { auth })).status).toBe(201);
  });

  it('two at once make no fourth', async () => {
    const { userId, auth } = await user();
    await openRuns(userId, LIMITS.openRunsAtOnce - 1);
    const offices = [await insertOffice(testApp.deps.db), await insertOffice(testApp.deps.db)];
    const answers = await Promise.all(offices.map((office) => run(office.id, { auth })));
    expect(answers.map((answer) => answer.status).sort()).toEqual([
      201,
      ERROR_CODES.run_limit_reached.status,
    ]);
    expect(await openIds(userId)).toHaveLength(LIMITS.openRunsAtOnce);
  });

  it('more runs from before the limit stay, and no new one starts', async () => {
    const { userId, auth } = await user();
    const old = await openRuns(userId, 5);
    const office = await insertOffice(testApp.deps.db);
    await expectEnvelope(await run(office.id, { auth }), 'run_limit_reached');
    // One dropped of five leaves four: the swap is refused, and all five stand.
    await expectEnvelope(
      await run(office.id, { auth, body: { insteadOf: old[0] } }),
      'run_limit_reached',
    );
    expect((await openIds(userId)).sort()).toEqual([...old].sort());
    for (const id of old.slice(0, 2)) {
      await drop(id, auth);
    }
    const swapped = await run(office.id, { auth, body: { insteadOf: old[2] } });
    expect(swapped.status).toBe(201);
    expect(await openIds(userId)).toHaveLength(LIMITS.openRunsAtOnce);
  });
});

describe('one run instead of another', () => {
  it('ends the one and starts the other', async () => {
    const { userId, auth } = await user();
    const [first = '', ...rest] = await openRuns(userId, LIMITS.openRunsAtOnce);
    const office = await insertOffice(testApp.deps.db);
    const response = await run(office.id, { auth, body: { insteadOf: first } });
    expect(response.status).toBe(201);
    const { declaration } = await detailOf(response);
    expect((await openIds(userId)).sort()).toEqual([...rest, declaration.id].sort());
    const dropped = (await rowsOf(userId)).find((row) => row.id === first);
    expect(dropped?.endedAt?.toISOString()).toBe(now().toISOString());

    // The same request again answers the run it started, and ends nothing more.
    const again = await run(office.id, { auth, body: { insteadOf: first } });
    expect(again.status).toBe(200);
    expect((await detailOf(again)).declaration.id).toBe(declaration.id);
    const other = await run(office.id, { auth, body: { insteadOf: rest[0] } });
    expect(other.status).toBe(200);
    expect(await openIds(userId)).toHaveLength(LIMITS.openRunsAtOnce);
  });

  it('swaps below the limit too', async () => {
    const { userId, auth } = await user();
    const [only = ''] = await openRuns(userId, 1);
    const office = await insertOffice(testApp.deps.db);
    const response = await run(office.id, { auth, body: { insteadOf: only } });
    expect(response.status).toBe(201);
    expect(await openIds(userId)).toEqual([(await detailOf(response)).declaration.id]);
  });

  it('what refuses the new run leaves the old one open', async () => {
    const { userId, auth } = await user();
    const old = await openRuns(userId, LIMITS.openRunsAtOnce, 1);
    const body = { insteadOf: old[0] };
    const retired = await insertOffice(testApp.deps.db, { retiredAt: now() });
    await expectEnvelope(await run(retired.id, { auth, body }), 'office_retired');
    const placeholder = await insertOffice(testApp.deps.db, { placeholder: true });
    await expectEnvelope(await run(placeholder.id, { auth, body }), 'office_not_runnable');
    await expectEnvelope(await run(UNKNOWN_ID, { auth, body }), 'not_found');
    const shape = await insertBallotShape(testApp.deps.db, 'PARTY_PRIMARIES', testApp.deps.clock);
    // Refused after the old run was ended inside the transaction.
    await expectEnvelope(
      await run(shape.officeId, { auth, body: { ...body, ballotLine: 'party:green' } }),
      'ballot_line_invalid',
    );
    expect((await openIds(userId)).sort()).toEqual([...old].sort());
    expect(await runTaps(userId)).toHaveLength(0);
  });

  it('a new account past its taps of the day keeps the old run', async () => {
    const { userId, auth } = await user(3 * DAY_MS);
    for (let tap = 0; tap < LIMITS.runTapsPerDayNew - LIMITS.openRunsAtOnce; tap += 1) {
      await runAndDrop(auth);
    }
    const old = await openRuns(userId, LIMITS.openRunsAtOnce);
    const office = await insertOffice(testApp.deps.db);
    await expectEnvelope(
      await run(office.id, { auth, body: { insteadOf: old[0] } }),
      'daily_limit_reached',
    );
    expect((await openIds(userId)).sort()).toEqual([...old].sort());
  });

  it("drops only an open run of one's own", async () => {
    const { userId, auth } = await user();
    const stranger = await user();
    const [theirs = ''] = await openRuns(stranger.userId, 1);
    const ended = await insertDeclaration(testApp.deps.db, { userId, endedAt: now() });
    const office = await insertOffice(testApp.deps.db);
    for (const insteadOf of [theirs, ended.id, UNKNOWN_ID]) {
      await expectEnvelope(await run(office.id, { auth, body: { insteadOf } }), 'not_found');
    }
    expect(await openIds(stranger.userId)).toEqual([theirs]);
    expect(await openIds(userId)).toEqual([]);
    const bad = await expectEnvelope(
      await run(office.id, { auth, body: { insteadOf: 'the first' } }),
      'invalid_request',
    );
    expect(Object.keys(bad.error.fields)).toEqual(['insteadOf']);
  });

  it('a public run that is dropped is gone for others too', async () => {
    const { userId, auth } = await user();
    const listing = await insertOffice(testApp.deps.db);
    const row = await insertDeclaration(testApp.deps.db, {
      userId,
      officeId: listing.id,
      public: true,
    });
    const listed = async (): Promise<string[]> => {
      const response = await testApp.request.get(`/v1/offices/${listing.id}/declarations`, {});
      expect(response.status).toBe(200);
      return PublicDeclarationViewPageSchema.parse(await response.json()).items.map(
        (item) => item.id,
      );
    };
    expect(await listed()).toEqual([row.id]);
    const office = await insertOffice(testApp.deps.db);
    expect((await run(office.id, { auth, body: { insteadOf: row.id } })).status).toBe(201);
    expect(await listed()).toEqual([]);
  });
});
