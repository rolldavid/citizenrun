import { rateLimits, sessions, users } from '@citizenrun/db';
import {
  insertDeclaration,
  insertElection,
  insertFilingTrack,
  insertFollow,
  insertJurisdiction,
  insertOffice,
  insertUser,
  registerScanValue,
  scanForLeaks,
} from '@citizenrun/db/testing';
import { CalendarFeedLinkSchema, ERROR_CODES, ErrorEnvelopeSchema } from '@citizenrun/shared';
import type { ErrorCode } from '@citizenrun/shared';
import { randomToken } from '@citizenrun/shared/crypto';
import { FakeClock, eachZone, marker } from '@citizenrun/shared/testing';
import { count, eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { signIn } from '../../testing/auth.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import type { TestAuth, TestRequestOptions, TestResponse } from '../../testing/request.ts';
import { calendarTokenHash, uidHost } from '../../services/calendar/calendar-token.ts';

// E-CAL-02: TEST-api-CAL, TEST-calendar and CTL-27 for GET /v1/calendar/:token.ics.
const NOW = new Date('2027-01-10T15:20:30.500Z');
// Whole seconds from NOW to the end of its UTC hour, rounded up.
const SECONDS_TO_HOUR_END = 2370;
const HOUR_MS = 3_600_000;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const PER_TOKEN_PER_REPLICA = 30; // 60 an hour, halved per replica
const PER_ADDRESS_PER_REPLICA = 60; // 120 an hour, halved per replica
const FEED_PREFIX = '/v1/calendar/';
const ELECTION_DATE = '2099-11-03';
const DEADLINE = '2027-03-05';

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp({ clock: new FakeClock(NOW) });
});

async function user(
  overrides: Parameters<typeof insertUser>[1] = {},
  kind: 'bearer' | 'cookie' = 'bearer',
): Promise<{ userId: string; auth: TestAuth }> {
  const row = await insertUser(testApp.deps.db, overrides);
  return { userId: row.id, auth: await signIn(testApp.deps.db, row, kind) };
}

/** A declaration of `userId` on a new office in its own jurisdiction, with one election and its track. */
async function declarationOf(
  userId: string,
  options: { partisanParty?: string; endedAt?: Date } = {},
): Promise<string> {
  const { db } = testApp.deps;
  const ctx = { now: NOW };
  const party = options.partisanParty ?? null;
  const jurisdiction = await insertJurisdiction(db, { timezone: 'America/New_York' });
  const office = await insertOffice(db, {
    jurisdictionId: jurisdiction.id,
    partisan: party !== null,
  });
  const election = await insertElection(
    db,
    {
      officeId: office.id,
      kind: party === null ? 'general' : 'primary',
      party,
      electionDate: ELECTION_DATE,
    },
    ctx,
  );
  await insertFilingTrack(
    db,
    {
      electionId: election.id,
      track: party === null ? 'nonpartisan' : 'party_primary',
      opensOn: null,
      closesOn: DEADLINE,
      closesTime: '12:00',
    },
    ctx,
  );
  const row = await insertDeclaration(
    db,
    {
      userId,
      officeId: office.id,
      ballotLine: party === null ? null : `party:${party}`,
      ...(options.endedAt === undefined ? {} : { endedAt: options.endedAt }),
    },
    ctx,
  );
  return row.id;
}

/** Turns the feed on for `auth` and returns the token, registered with the privacy scan. */
async function createFeed(auth: TestAuth): Promise<string> {
  const response = await testApp.request.post('/v1/me/calendar-token', { auth });
  expect(response.status).toBe(201);
  const { url } = CalendarFeedLinkSchema.parse(await response.json());
  const token = url.slice(url.indexOf(FEED_PREFIX) + FEED_PREFIX.length, -'.ics'.length);
  registerScanValue(token);
  return token;
}

/** A token no user holds, registered with the privacy scan. */
function unknownToken(): string {
  const token = randomToken();
  registerScanValue(token);
  return token;
}

function feed(token: string, options: TestRequestOptions = {}): Promise<TestResponse> {
  return testApp.request.get(`${FEED_PREFIX}${token}.ics`, options);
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

const unfold = (body: string): string => body.replace(/\r\n[ \t]/g, '');

function uidOf(declarationId: string, kind: string): string {
  return `UID:${declarationId}-${kind}@${uidHost(testApp.deps.env.PUBLIC_URL)}`;
}

async function rateLimitRows(): Promise<number> {
  const [row] = await testApp.deps.db.select({ n: count() }).from(rateLimits);
  return row?.n ?? 0;
}

describe('GET /v1/calendar/:token.ics', () => {
  it('ok', async () => {
    const { userId, auth } = await user();
    const declarationId = await declarationOf(userId);
    const token = await createFeed(auth);
    const response = await feed(token);
    expect(response.status).toBe(200);
    const body = unfold(await response.text());
    expect(body.startsWith('BEGIN:VCALENDAR')).toBe(true);
    expect(body).toContain(uidOf(declarationId, 'deadline'));
  });

  it('rejects invalid input', async () => {
    const response = await testApp.request.get(`${FEED_PREFIX}${'a'.repeat(42)}.ics`);
    const text = await expectEnvelope(response, 'invalid_request');
    expect(JSON.parse(text)).toMatchObject({ error: { fields: { file: 'invalid_format' } } });
    await expectEnvelope(
      await testApp.request.get(`${FEED_PREFIX}${'a'.repeat(43)}.ICS`),
      'invalid_request',
    );
  });

  it('envelope on every error', async () => {
    await expectEnvelope(await testApp.request.get(`${FEED_PREFIX}short.ics`), 'invalid_request');
    const token = unknownToken();
    const text = await expectEnvelope(await feed(token), 'not_found');
    expect(text).not.toContain(token);
    expect(text).not.toContain(calendarTokenHash(token));
  });

  it('rate-limited', async () => {
    for (let call = 0; call < PER_ADDRESS_PER_REPLICA; call += 1) {
      expect((await feed(unknownToken())).status).toBe(404);
    }
    const response = await feed(unknownToken());
    await expectEnvelope(response, 'rate_limited');
    expect(response.headers.get('retry-after')).toBe(String(SECONDS_TO_HOUR_END));
  });

  it('a rotated token stops working', async () => {
    const { userId, auth } = await user();
    await declarationOf(userId);
    const first = await createFeed(auth);
    expect((await feed(first)).status).toBe(200);
    const second = await createFeed(auth);
    await expectEnvelope(await feed(first), 'not_found');
    expect((await feed(second)).status).toBe(200);
  });

  it('a disabled token is 404', async () => {
    const { userId, auth } = await user();
    await declarationOf(userId);
    const token = await createFeed(auth);
    expect((await testApp.request.delete('/v1/me/calendar-token', { auth })).status).toBe(204);
    await expectEnvelope(await feed(token), 'not_found');
  });

  it("a deleting user's token is 404", async () => {
    const { userId, auth } = await user();
    await declarationOf(userId);
    const token = await createFeed(auth);
    await testApp.deps.db
      .update(users)
      .set({ status: 'deleting', deletionRequestedAt: NOW })
      .where(eq(users.id, userId));
    await expectEnvelope(await feed(token), 'not_found');
  });

  it("a suspended user's feed still answers", async () => {
    const { userId, auth } = await user();
    const declarationId = await declarationOf(userId);
    const token = await createFeed(auth);
    await testApp.deps.db
      .update(users)
      .set({ status: 'suspended', suspendedAt: NOW, suspendedReason: 'other' })
      .where(eq(users.id, userId));
    const response = await feed(token);
    expect(response.status).toBe(200);
    expect(unfold(await response.text())).toContain(uidOf(declarationId, 'deadline'));
  });

  it('open declarations only', async () => {
    const { userId, auth } = await user();
    const first = await declarationOf(userId);
    const second = await declarationOf(userId);
    const ended = await declarationOf(userId, { endedAt: NOW });
    const other = await user();
    const theirs = await declarationOf(other.userId);
    const token = await createFeed(auth);
    await eachZone(async () => {
      const body = unfold(await (await feed(token)).text());
      expect(body).toContain(uidOf(first, 'deadline'));
      expect(body).toContain(uidOf(second, 'deadline'));
      expect(body).toContain(uidOf(first, 'election'));
      expect(body).not.toContain(ended);
      expect(body).not.toContain(theirs);
      expect(body.split('\r\n').filter((line) => line.startsWith('DTSTART'))).toEqual([
        'DTSTART;VALUE=DATE:20270305',
        'DTSTART;VALUE=DATE:20991103',
        'DTSTART;VALUE=DATE:20270305',
        'DTSTART;VALUE=DATE:20991103',
      ]);
    });
  });

  it('the election days of followed offices, for a reader with no declaration too', async () => {
    const { db } = testApp.deps;
    const { userId, auth } = await user();
    const other = await user();
    const office = await insertOffice(db, { partisan: false });
    await insertElection(
      db,
      {
        officeId: office.id,
        kind: 'general',
        party: null,
        electionDate: ELECTION_DATE,
        fieldMeta: {
          election_date: {
            source_url: 'https://example.test/fixture-day',
            quote: null,
            confidence: 'medium',
            checked_at: '2027-01-02T00:00:00.000Z',
          },
        },
      },
      { now: NOW },
    );
    const target = { targetType: 'office' as const, targetId: office.id };
    await insertFollow(db, { followerId: userId, ...target }, { now: NOW });
    const mine = unfold(await (await feed(await createFeed(auth))).text());
    expect(mine).toContain(uidOf(office.id, 'election'));
    expect(mine).not.toContain(userId);
    const theirs = unfold(await (await feed(await createFeed(other.auth))).text());
    expect(theirs).not.toContain(office.id);
    // Two readers of one office get the same entry: nothing in it tells who follows.
    await insertFollow(db, { followerId: other.userId, ...target }, { now: NOW });
    expect(unfold(await (await feed(await createFeed(other.auth))).text())).toBe(mine);
  });

  it('no ballot line in the feed', async () => {
    const { userId, auth } = await user();
    const party = marker().toLowerCase();
    const declarationId = await declarationOf(userId, { partisanParty: party });
    const token = await createFeed(auth);
    const body = await (await feed(token)).text();
    // The line selects the primary's track: its events are there, the line and party are not.
    expect(unfold(body)).toContain(uidOf(declarationId, 'deadline'));
    expect(body.toLowerCase()).not.toContain(party);
    expect(unfold(body).toLowerCase()).not.toContain(party);
    expect(unfold(body)).not.toContain('party:');
  });

  it('headers as stated', async () => {
    const { userId, auth } = await user();
    await declarationOf(userId);
    const token = await createFeed(auth);
    const response = await feed(token);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('text/calendar; charset=utf-8');
    expect(response.headers.get('cache-control')).toBe('private, max-age=3600');
    const etag = response.headers.get('etag');
    expect(etag).toMatch(/^"[0-9a-f]{16}"$/);
    expect(response.headers.get('x-robots-tag')).toBe('noindex');
    expect(response.headers.get('content-disposition')).toBeNull();
    const lines = unfold(await response.text()).split('\r\n');
    // A 12-hour refresh hint (43,200 seconds) and a calendar name.
    expect(lines).toContain('REFRESH-INTERVAL;VALUE=DURATION:PT12H');
    expect(lines).toContain('X-PUBLISHED-TTL:PT12H');
    expect(lines.some((line) => line.startsWith('X-WR-CALNAME:'))).toBe(true);

    const again = await feed(token, { headers: { 'If-None-Match': etag ?? '' } });
    expect(again.status).toBe(304);
    expect(await again.text()).toBe('');
    expect(again.headers.get('etag')).toBe(etag);
    expect(again.headers.get('x-robots-tag')).toBe('noindex');
    expect(again.headers.get('cache-control')).toBe('private, max-age=3600');
  });

  it('the token is never logged', async () => {
    const { userId, auth } = await user();
    await declarationOf(userId);
    const token = await createFeed(auth);
    expect((await feed(token)).status).toBe(200);
    expect((await feed(unknownToken())).status).toBe(404);
    const limited = unknownToken();
    for (let call = 0; call < PER_TOKEN_PER_REPLICA; call += 1) {
      await feed(limited);
    }
    expect((await feed(limited)).status).toBe(429);
    await scanForLeaks(testApp.deps.db);
    const done = testApp.logs.filter((line) => line.parsed['event'] === 'request.done');
    const feedLines = done.filter((line) => line.parsed['route'] === '/v1/calendar/:file');
    expect(feedLines.length).toBe(PER_TOKEN_PER_REPLICA + 3);
    for (const line of testApp.logs) {
      expect(line.raw).not.toContain(token);
      expect(line.raw).not.toContain(calendarTokenHash(token));
      expect(line.raw).not.toContain(calendarTokenHash(token).slice(0, 16));
    }
  });

  it('per token in memory', async () => {
    const { userId, auth } = await user();
    await declarationOf(userId);
    const token = await createFeed(auth);
    const before = await rateLimitRows();
    for (let call = 0; call < PER_TOKEN_PER_REPLICA; call += 1) {
      expect((await feed(token, { ip: `203.0.113.${String(call + 1)}` })).status).toBe(200);
    }
    const response = await feed(token, { ip: '198.51.100.7' });
    await expectEnvelope(response, 'rate_limited');
    expect(response.headers.get('retry-after')).toBe(String(SECONDS_TO_HOUR_END));
    expect(await rateLimitRows()).toBe(before);
    // A second app keeps its own count.
    const second = await createTestApp({ clock: new FakeClock(NOW) });
    expect((await second.request.get(`${FEED_PREFIX}${token}.ics`)).status).toBe(200);
    // A new hour starts again.
    testApp.deps.clock.set(new Date(NOW.getTime() + HOUR_MS));
    expect((await feed(token, { ip: '198.51.100.7' })).status).toBe(200);
  });

  it('per address in memory', async () => {
    const before = await rateLimitRows();
    for (let call = 0; call < PER_ADDRESS_PER_REPLICA; call += 1) {
      await expectEnvelope(await feed(unknownToken()), 'not_found');
    }
    await expectEnvelope(await feed(unknownToken()), 'rate_limited');
    // Another address keeps its own count.
    await expectEnvelope(await feed(unknownToken(), { ip: '198.51.100.7' }), 'not_found');
    expect(await rateLimitRows()).toBe(before);
  });

  it('no session is read', async () => {
    const owner = await user();
    const declarationId = await declarationOf(owner.userId);
    const token = await createFeed(owner.auth);
    const other = await user({}, 'cookie');
    const earlier = new Date(NOW.getTime() - 2 * HOUR_MS);
    await testApp.deps.db
      .update(sessions)
      .set({ lastSeenAt: earlier })
      .where(eq(sessions.userId, other.userId));
    const response = await feed(token, { auth: other.auth });
    expect(response.status).toBe(200);
    expect(unfold(await response.text())).toContain(uidOf(declarationId, 'deadline'));
    const [session] = await testApp.deps.db
      .select({ lastSeenAt: sessions.lastSeenAt })
      .from(sessions)
      .where(eq(sessions.userId, other.userId));
    expect(session?.lastSeenAt?.toISOString()).toBe(earlier.toISOString());
    expect(response.headers.get('set-cookie')).toBeNull();
  });
});
