import {
  insertDeclaration,
  insertElection,
  insertFilingTrack,
  insertJurisdiction,
  insertOffice,
  insertRateCounter,
  insertUser,
  saveExchange,
} from '@citizenrun/db/testing';
import { ERROR_CODES, ErrorEnvelopeSchema } from '@citizenrun/shared';
import type { ErrorCode } from '@citizenrun/shared';
import { FakeClock, eachZone } from '@citizenrun/shared/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { signIn } from '../../testing/auth.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import type { TestAuth, TestRequestOptions, TestResponse } from '../../testing/request.ts';
import { uidHost } from '../../services/calendar/calendar-token.ts';

// E-CAL-01: TEST-api-CAL, TEST-calendar and CTL-27 for GET /v1/declarations/:id/calendar.ics.
const NOW = new Date('2027-01-10T15:20:30.000Z');
const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const DAY_MS = 24 * 60 * MINUTE_MS;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const UNKNOWN_ID = '00000000-0000-7000-8000-00000000ffff';
const RUN_READS_PER_MINUTE = 300;
const DATES = {
  opens: '2027-02-15',
  deadline: '2027-03-05',
  petition: '2027-03-01',
  election: '2099-11-03',
} as const;

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp({ clock: new FakeClock(NOW) });
});

async function user(
  overrides: Parameters<typeof insertUser>[1] = {},
): Promise<{ userId: string; auth: TestAuth }> {
  const row = await insertUser(testApp.deps.db, overrides);
  return { userId: row.id, auth: await signIn(testApp.deps.db, row, 'bearer') };
}

/** A declaration of `userId` on a nonpartisan office whose one election has all four dates. */
async function declarationOf(
  userId: string,
  overrides: Parameters<typeof insertDeclaration>[1] = {},
): Promise<{ id: string; slug: string }> {
  const { db } = testApp.deps;
  const ctx = { now: NOW };
  const jurisdiction = await insertJurisdiction(db, { timezone: 'America/New_York' });
  const office = await insertOffice(db, { jurisdictionId: jurisdiction.id, partisan: false });
  const election = await insertElection(
    db,
    { officeId: office.id, kind: 'general', party: null, electionDate: DATES.election },
    ctx,
  );
  await insertFilingTrack(
    db,
    {
      electionId: election.id,
      track: 'nonpartisan',
      opensOn: DATES.opens,
      closesOn: DATES.deadline,
      closesTime: '12:00',
      petitionDue: DATES.petition,
    },
    ctx,
  );
  const row = await insertDeclaration(db, { userId, officeId: office.id, ...overrides }, ctx);
  return { id: row.id, slug: office.slug };
}

function pathOf(id: string): string {
  return `/v1/declarations/${id}/calendar.ics`;
}

function download(id: string, options: TestRequestOptions = {}): Promise<TestResponse> {
  return testApp.request.get(pathOf(id), options);
}

async function expectEnvelope(response: TestResponse, code: ErrorCode): Promise<unknown> {
  expect(response.status).toBe(ERROR_CODES[code].status);
  expect(response.headers.get('x-request-id')).toMatch(UUID_PATTERN);
  expect(response.headers.get('content-type')).toMatch(/^application\/json/);
  expect(response.headers.get('cache-control')).toBe('no-store');
  const body: unknown = await response.json();
  expect(ErrorEnvelopeSchema.safeParse(body).success).toBe(true);
  expect(body).toMatchObject({ error: { code, message: ERROR_CODES[code].message } });
  return body;
}

const unfold = (body: string): string => body.replace(/\r\n[ \t]/g, '');

describe('GET /v1/declarations/:id/calendar.ics', () => {
  it('ok', async () => {
    const { userId, auth } = await user();
    const { id } = await declarationOf(userId);
    const response = await download(id, { auth });
    expect(response.status).toBe(200);
    const text = await response.text();
    expect(text.startsWith('BEGIN:VCALENDAR')).toBe(true);
    expect(unfold(text)).toContain(`UID:${id}-deadline@${uidHost(testApp.deps.env.PUBLIC_URL)}`);
  });

  it('rejects invalid input', async () => {
    const { auth } = await user();
    const response = await download('not-a-uuid', { auth });
    const body = await expectEnvelope(response, 'invalid_request');
    expect(body).toMatchObject({ error: { fields: { id: 'invalid_format' } } });
    const longTag = await download(UNKNOWN_ID, {
      auth,
      headers: { 'If-None-Match': `"${'a'.repeat(500)}"` },
    });
    const longBody = await expectEnvelope(longTag, 'invalid_request');
    expect(longBody).toMatchObject({ error: { fields: { 'if-none-match': 'too_long' } } });
  });

  it('envelope on every error', async () => {
    await expectEnvelope(await download(UNKNOWN_ID), 'unauthenticated');
    const { auth } = await user();
    await expectEnvelope(await download('not-a-uuid', { auth }), 'invalid_request');
    await expectEnvelope(await download(UNKNOWN_ID, { auth }), 'not_found');
  });

  it('requires a session', async () => {
    const { userId } = await user();
    const { id } = await declarationOf(userId);
    await expectEnvelope(await download(id), 'unauthenticated');
    const row = await insertUser(testApp.deps.db);
    const expired = await signIn(testApp.deps.db, row, 'bearer', {
      authenticatedAt: new Date(NOW.getTime() - 100 * DAY_MS),
      expiresAt: new Date(NOW.getTime() - MINUTE_MS),
    });
    await expectEnvelope(await download(id, { auth: expired }), 'unauthenticated');
  });

  it('hides what the viewer may not see', async () => {
    const owner = await user();
    const { id } = await declarationOf(owner.userId);
    const { auth } = await user();
    const theirs = await download(id, { auth });
    const unknown = await download(UNKNOWN_ID, { auth });
    expect(theirs.status).toBe(404);
    expect(unknown.status).toBe(404);
    expect(await theirs.text()).toBe(await unknown.text());
  });

  it('rate-limited', async () => {
    const { userId, auth } = await user();
    const { id } = await declarationOf(userId);
    const windowStart = new Date(Math.floor(NOW.getTime() / MINUTE_MS) * MINUTE_MS);
    await insertRateCounter(testApp.deps.db, {
      key: `u:${userId}:runread:1m`,
      windowStart,
      count: RUN_READS_PER_MINUTE,
    });
    const response = await download(id, { auth });
    await expectEnvelope(response, 'rate_limited');
    const left = Math.ceil((windowStart.getTime() + MINUTE_MS - NOW.getTime()) / SECOND_MS);
    expect(response.headers.get('retry-after')).toBe(String(left));
  });

  it('the per-declaration file needs a session', async () => {
    const owner = await user();
    const { id } = await declarationOf(owner.userId);
    await expectEnvelope(await download(id), 'unauthenticated');
    const other = await user();
    await expectEnvelope(await download(id, { auth: other.auth }), 'not_found');
    expect((await download(id, { auth: owner.auth })).status).toBe(200);
  });

  it('headers as stated', async () => {
    const { userId, auth } = await user();
    const { id, slug } = await declarationOf(userId);
    const response = await download(id, { auth });
    const text = await response.text();
    await saveExchange(
      'calendar-declaration-file',
      { method: 'GET', path: pathOf(id) },
      response,
      text,
    );
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('text/calendar; charset=utf-8');
    expect(response.headers.get('cache-control')).toBe('private, max-age=3600');
    expect(response.headers.get('etag')).toMatch(/^"[0-9a-f]{16}"$/);
    expect(response.headers.get('x-robots-tag')).toBe('noindex');
    expect(response.headers.get('content-disposition')).toBe(`attachment; filename="${slug}.ics"`);
    expect(text).toContain('BEGIN:VEVENT');
  });

  it('If-None-Match gives 304', async () => {
    const { userId, auth } = await user();
    const { id } = await declarationOf(userId);
    const first = await download(id, { auth });
    const etag = first.headers.get('etag');
    expect(etag).toMatch(/^"[0-9a-f]{16}"$/);
    const second = await download(id, { auth, headers: { 'If-None-Match': etag ?? '' } });
    expect(second.status).toBe(304);
    expect(await second.text()).toBe('');
    expect(second.headers.get('etag')).toBe(etag);
    expect(second.headers.get('x-robots-tag')).toBe('noindex');
    expect(second.headers.get('cache-control')).toBe('private, max-age=3600');
    const other = await download(id, { auth, headers: { 'If-None-Match': '"0000000000000000"' } });
    expect(other.status).toBe(200);
  });

  it('no client header needed', async () => {
    const { userId, auth } = await user();
    const { id } = await declarationOf(userId);
    expect((await download(id, { auth, client: null })).status).toBe(200);
    // A build below MIN_CLIENT_VERSION_IOS (1.0.0 in the test environment) is never answered 426 here.
    expect(testApp.deps.env.MIN_CLIENT_VERSION_IOS).toBe('1.0.0');
    expect((await download(id, { auth, client: 'ios/0.0.1' })).status).toBe(200);
  });

  it('an ended declaration still downloads', async () => {
    const { userId, auth } = await user();
    const { id } = await declarationOf(userId, { endedAt: NOW });
    const response = await download(id, { auth });
    expect(response.status).toBe(200);
    expect(unfold(await response.text())).toContain('DTSTART;VALUE=DATE:20270305');
  });

  it('four all-day events in either zone', async () => {
    const { userId, auth } = await user();
    const { id } = await declarationOf(userId);
    await eachZone(async () => {
      const response = await download(id, { auth });
      expect(response.status).toBe(200);
      const body = unfold(await response.text());
      const starts = body.split('\r\n').filter((line) => line.startsWith('DTSTART'));
      expect(starts).toEqual([
        `DTSTART;VALUE=DATE:${DATES.opens.replaceAll('-', '')}`,
        `DTSTART;VALUE=DATE:${DATES.deadline.replaceAll('-', '')}`,
        `DTSTART;VALUE=DATE:${DATES.petition.replaceAll('-', '')}`,
        `DTSTART;VALUE=DATE:${DATES.election.replaceAll('-', '')}`,
      ]);
      expect(body).toContain('Closes at 12:00 noon Eastern.');
    });
  });
});
