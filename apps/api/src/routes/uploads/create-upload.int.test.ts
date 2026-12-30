import { uploads } from '@citizenrun/db';
import type { NewUploadRow } from '@citizenrun/db';
import {
  getTestObject,
  idAt,
  insertPerson,
  insertRateCounter,
  insertUpload,
  insertUser,
  itWithFeedOpen,
  makeUpload,
  registerScanValue,
  uploadWithPolicy,
  withFeedOpen,
} from '@citizenrun/db/testing';
import { ERROR_CODES, ErrorEnvelopeSchema, UploadTicketSchema } from '@citizenrun/shared';
import type { ErrorCode, UploadTicket } from '@citizenrun/shared';
import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { flagsOf } from '../../deps.ts';
import { issueUploadTicket } from '../../services/uploads/create-upload.ts';
import { signIn } from '../../testing/auth.ts';
import { createTestApp } from '../../testing/app.ts';
import { withWritesHeld } from '../../testing/held-writes.ts';
import type { TestApp } from '../../testing/app.ts';
import type { TestRequestOptions, TestResponse } from '../../testing/request.ts';

// E-UPL-01: TEST-api-UPL for POST /v1/uploads (CTL-05), against the worker's media test bucket.
const PATH = '/v1/uploads';
const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const PHOTO_LIMIT = 8_388_608;
// uploads.create: 30 a minute per user.
const UPLOADS_LIMIT = 30;
const AVATAR_PER_DAY = 20;

type Envelope = { error: { code: string; message: string; fields: Record<string, string> } };

const AVATAR_JPEG = { kind: 'photo', purpose: 'avatar', contentType: 'image/jpeg', size: 500_000 };

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp();
  // Five seconds into a minute, so no case crosses a minute window.
  const at = testApp.deps.clock.now();
  testApp.deps.clock.set(
    new Date(Math.floor(at.getTime() / MINUTE_MS) * MINUTE_MS + 5 * SECOND_MS),
  );
});

function now(): Date {
  return testApp.deps.clock.now();
}

function ago(ms: number): Date {
  return new Date(now().getTime() - ms);
}

function createUpload(body: unknown, options: TestRequestOptions = {}): Promise<TestResponse> {
  return testApp.request.post(PATH, { body, ...options });
}

async function expectEnvelope(response: TestResponse, code: ErrorCode): Promise<Envelope> {
  expect(response.status).toBe(ERROR_CODES[code].status);
  expect(response.headers.get('x-request-id')).toMatch(UUID_PATTERN);
  expect(response.headers.get('cache-control')).toBe('no-store');
  const body = JSON.parse(await response.text()) as Envelope; // checked against the schema below
  expect(ErrorEnvelopeSchema.safeParse(body).success).toBe(true);
  expect(body.error.code).toBe(code);
  expect(body.error.message).toBe(ERROR_CODES[code].message);
  return body;
}

async function expectTicket(response: TestResponse): Promise<UploadTicket> {
  expect(response.status).toBe(201);
  return UploadTicketSchema.parse(await response.json());
}

/** A user signed in by bearer (an `ios` client). */
async function member(overrides: Parameters<typeof insertUser>[1] = {}) {
  const user = await insertUser(testApp.deps.db, overrides);
  const auth = await signIn(testApp.deps.db, user, 'bearer');
  return { user, auth };
}

async function uploadsOf(userId: string) {
  return testApp.deps.db
    .select()
    .from(uploads)
    .where(eq(uploads.userId, userId))
    .orderBy(uploads.id);
}

function filledBytes(length: number): Uint8Array {
  const bytes = new Uint8Array(length);
  for (let index = 0; index < length; index += 1) {
    bytes[index] = index % 251;
  }
  return bytes;
}

// `count` avatar rows of the user, the oldest at `oldest` and the rest spread over the next hour.
async function avatarRows(userId: string, oldest: Date, count: number): Promise<void> {
  for (let index = 0; index < count; index += 1) {
    const createdAt = new Date(oldest.getTime() + index * MINUTE_MS);
    await insertUpload(testApp.deps.db, { userId, id: idAt(createdAt), createdAt });
  }
}

describe('POST /v1/uploads', () => {
  it('ok', async () => {
    const { user, auth } = await member();
    const response = await createUpload(AVATAR_JPEG, { auth });
    expect(response.headers.get('cache-control')).toBe('no-store');
    const ticket = await expectTicket(response);
    expect(ticket.method).toBe('POST');
    expect(ticket.headers).toEqual({});
    expect(ticket.maxBytes).toBe(PHOTO_LIMIT);
    expect(ticket.expiresAt).toBe(new Date(now().getTime() + 300 * SECOND_MS).toISOString());
    expect(ticket.key).toBe(`incoming/${user.id}/${ticket.uploadId}.jpg`);

    const rows = await uploadsOf(user.id);
    expect(rows).toHaveLength(1);
    const [row] = rows;
    expect(row?.id).toBe(ticket.uploadId);
    expect(row?.key).toBe(ticket.key);
    expect(row?.purpose).toBe('avatar');
    expect(row?.kind).toBe('photo');
    expect(row?.platform).toBe('ios');
    expect(row?.contentType).toBe('image/jpeg');
    expect(row?.maxBytes).toBe(PHOTO_LIMIT);
    expect(row?.declaredBytes).toBe(500_000);
    expect(row?.consumedAt).toBeNull();

    const bytes = filledBytes(500_000);
    const posted = await uploadWithPolicy(ticket, bytes, 'image/jpeg');
    expect(posted.status).toBeGreaterThanOrEqual(200);
    expect(posted.status).toBeLessThan(300);
    const stored = await getTestObject('media', ticket.key);
    expect(stored).not.toBeNull();
    expect(stored?.length).toBe(bytes.length);
    expect(Buffer.from(stored ?? new Uint8Array()).equals(Buffer.from(bytes))).toBe(true);
  });

  it('a web ticket records the web platform', async () => {
    const user = await insertUser(testApp.deps.db);
    const cookie = await signIn(testApp.deps.db, user, 'cookie');
    await expectTicket(await createUpload(AVATAR_JPEG, { auth: cookie }));
    const [row] = await uploadsOf(user.id);
    expect(row?.platform).toBe('web');
  });

  it('declared size over the limit is refused', async () => {
    const { user, auth } = await member();
    const body = await expectEnvelope(
      await createUpload({ ...AVATAR_JPEG, size: PHOTO_LIMIT + 1 }, { auth }),
      'upload_too_large',
    );
    expect(body.error.fields).toEqual({ size: 'out_of_range' });
    expect(await uploadsOf(user.id)).toEqual([]);
  });

  it('a video with purpose avatar is 400', async () => {
    const { user, auth } = await member();
    const body = await expectEnvelope(
      await createUpload(
        { kind: 'video', purpose: 'avatar', contentType: 'video/mp4', size: 1000 },
        { auth },
      ),
      'invalid_request',
    );
    expect(body.error.fields).toEqual({ kind: 'not_allowed' });
    expect(await uploadsOf(user.id)).toEqual([]);
  });

  it('a disallowed type is refused', async () => {
    const { user, auth } = await member();
    const body = await expectEnvelope(
      await createUpload({ ...AVATAR_JPEG, contentType: 'image/heic' }, { auth }),
      'invalid_request',
    );
    expect(Object.keys(body.error.fields)).toEqual(['contentType']);
    expect(await uploadsOf(user.id)).toEqual([]);
  });

  it('image/png with kind video answers invalid_value on contentType', async () => {
    const { auth } = await member();
    const body = await expectEnvelope(
      await createUpload(
        { kind: 'video', purpose: 'avatar', contentType: 'image/png', size: 1000 },
        { auth },
      ),
      'invalid_request',
    );
    expect(body.error.fields['contentType']).toBe('invalid_value');
  });

  it('an unknown purpose answers 400 on purpose', async () => {
    const { user, auth } = await member();
    const body = await expectEnvelope(
      await createUpload({ ...AVATAR_JPEG, purpose: 'banner' }, { auth }),
      'invalid_request',
    );
    expect(Object.keys(body.error.fields)).toEqual(['purpose']);
    expect(await uploadsOf(user.id)).toEqual([]);
  });

  it('the twenty-first avatar ticket in 24 hours answers daily_limit_reached', async () => {
    const { user, auth } = await member();
    const oldest = ago(DAY_MS - 10 * SECOND_MS);
    await avatarRows(user.id, oldest, AVATAR_PER_DAY);
    const response = await createUpload(AVATAR_JPEG, { auth });
    await expectEnvelope(response, 'daily_limit_reached');
    expect(response.headers.get('retry-after')).toBe('10');
    expect(await uploadsOf(user.id)).toHaveLength(AVATAR_PER_DAY);
  });

  it('tickets asked for at once never pass the daily limit', async () => {
    const { user, auth } = await member();
    await avatarRows(user.id, ago(HOUR_MS), AVATAR_PER_DAY - 1);
    const answers = await withWritesHeld('uploads', 2, () => [
      createUpload(AVATAR_JPEG, { auth }),
      createUpload(AVATAR_JPEG, { auth }),
    ]);
    expect(answers.map((response) => response.status).sort()).toEqual([201, 429]);
    for (const response of answers.filter((answer) => answer.status === 429)) {
      await expectEnvelope(response, 'daily_limit_reached');
    }
    expect(await uploadsOf(user.id)).toHaveLength(AVATAR_PER_DAY);
  });

  it('the limit counts only avatar rows of the caller', async () => {
    const { user, auth } = await member();
    const other = await member();
    const oldest = ago(HOUR_MS);
    await avatarRows(other.user.id, oldest, AVATAR_PER_DAY);
    for (let index = 0; index < AVATAR_PER_DAY; index += 1) {
      const createdAt = new Date(oldest.getTime() + index * MINUTE_MS);
      await insertUpload(testApp.deps.db, {
        userId: user.id,
        id: idAt(createdAt),
        createdAt,
        purpose: 'post',
      });
    }
    await expectTicket(await createUpload(AVATAR_JPEG, { auth }));
  });

  it('a ticket 24 hours and 1 second after the oldest of twenty succeeds', async () => {
    const { user, auth } = await member();
    await avatarRows(user.id, ago(DAY_MS + SECOND_MS), 1);
    await avatarRows(user.id, ago(HOUR_MS), AVATAR_PER_DAY - 1);
    await expectTicket(await createUpload(AVATAR_JPEG, { auth }));
    expect(await uploadsOf(user.id)).toHaveLength(AVATAR_PER_DAY + 1);
  });

  it('requires a session', async () => {
    await expectEnvelope(await createUpload(AVATAR_JPEG), 'unauthenticated');
    const user = await insertUser(testApp.deps.db);
    const expired = await signIn(testApp.deps.db, user, 'bearer', {
      authenticatedAt: ago(100 * DAY_MS),
      expiresAt: ago(MINUTE_MS),
    });
    await expectEnvelope(await createUpload(AVATAR_JPEG, { auth: expired }), 'unauthenticated');
    expect(await uploadsOf(user.id)).toEqual([]);
  });

  it('suspended accounts cannot write', async () => {
    const { user, auth } = await member({
      status: 'suspended',
      suspendedAt: ago(DAY_MS),
      suspendedReason: 'spam',
    });
    await expectEnvelope(await createUpload(AVATAR_JPEG, { auth }), 'account_suspended');
    expect(await uploadsOf(user.id)).toEqual([]);
  });

  it('checks origin on cookie writes', async () => {
    const user = await insertUser(testApp.deps.db);
    const cookie = await signIn(testApp.deps.db, user, 'cookie');
    await expectEnvelope(
      await createUpload(AVATAR_JPEG, { auth: cookie, origin: null }),
      'origin_rejected',
    );
    await expectEnvelope(
      await createUpload(AVATAR_JPEG, { auth: cookie, origin: 'https://elsewhere.example.test' }),
      'origin_rejected',
    );
    expect(await uploadsOf(user.id)).toEqual([]);
  });

  it('an avatar ticket works at every onboarding step', async () => {
    for (const onboardingStep of ['photo', 'handle', 'issues', 'location', 'done'] as const) {
      const { user, auth } = await member({ onboardingStep });
      await expectTicket(await createUpload(AVATAR_JPEG, { auth }));
      expect(await uploadsOf(user.id)).toHaveLength(1);
    }
  });

  it('rejects invalid input', async () => {
    const { user, auth } = await member();
    const malformed = await testApp.app.request(
      new URL(PATH, testApp.deps.env.PUBLIC_URL).toString(),
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${auth.token}`,
          'Content-Type': 'application/json',
          'X-OS-Client': 'ios/1.4.0',
        },
        body: '{"',
      },
    );
    expect(malformed.status).toBe(400);
    expect(((await malformed.json()) as Envelope).error.code).toBe('invalid_request');

    const cases: { body: unknown; field: string }[] = [
      { body: {}, field: 'kind' },
      { body: { ...AVATAR_JPEG, kind: 'audio' }, field: 'kind' },
      { body: { ...AVATAR_JPEG, size: 0 }, field: 'size' },
      { body: { ...AVATAR_JPEG, size: 1.5 }, field: 'size' },
      { body: { ...AVATAR_JPEG, size: '500000' }, field: 'size' },
      { body: { ...AVATAR_JPEG, size: Number.MAX_SAFE_INTEGER + 2 }, field: 'size' },
      { body: { ...AVATAR_JPEG, contentType: 'text/html' }, field: 'contentType' },
    ];
    for (const { body, field } of cases) {
      const envelope = await expectEnvelope(await createUpload(body, { auth }), 'invalid_request');
      expect(Object.keys(envelope.error.fields)).toContain(field);
    }
    expect(await uploadsOf(user.id)).toEqual([]);

    // An unknown key is dropped, never refused or stored.
    const ticket = await expectTicket(
      await createUpload(
        { ...AVATAR_JPEG, key: 'avatars/someone/else.jpg', userId: 'x' },
        { auth },
      ),
    );
    expect(ticket.key.startsWith(`incoming/${user.id}/`)).toBe(true);
  });

  it('envelope on every error', async () => {
    await expectEnvelope(await createUpload(AVATAR_JPEG), 'unauthenticated');
    const { user, auth } = await member();
    await expectEnvelope(
      await createUpload({ ...AVATAR_JPEG, size: 0 }, { auth }),
      'invalid_request',
    );
    await expectEnvelope(
      await createUpload({ ...AVATAR_JPEG, size: PHOTO_LIMIT + 1 }, { auth }),
      'upload_too_large',
    );
    await expectEnvelope(
      await createUpload(AVATAR_JPEG, { auth, client: null }),
      'client_header_required',
    );
    await expectEnvelope(
      await createUpload(AVATAR_JPEG, { auth, client: 'ios/0.0.1' }),
      'upgrade_required',
    );
    const cookie = await signIn(testApp.deps.db, user, 'cookie');
    await expectEnvelope(
      await createUpload(AVATAR_JPEG, { auth: cookie, origin: null }),
      'origin_rejected',
    );
    await avatarRows(user.id, ago(HOUR_MS), AVATAR_PER_DAY);
    await expectEnvelope(await createUpload(AVATAR_JPEG, { auth }), 'daily_limit_reached');
    const suspended = await member({
      status: 'suspended',
      suspendedAt: ago(DAY_MS),
      suspendedReason: 'spam',
    });
    await expectEnvelope(
      await createUpload(AVATAR_JPEG, { auth: suspended.auth }),
      'account_suspended',
    );
  });

  it('rate-limited', async () => {
    const { user, auth } = await member();
    const windowStart = new Date(Math.floor(now().getTime() / MINUTE_MS) * MINUTE_MS);
    await insertRateCounter(testApp.deps.db, {
      key: `u:${user.id}:uploads:1m`,
      windowStart,
      count: UPLOADS_LIMIT,
    });
    const response = await createUpload(AVATAR_JPEG, { auth });
    await expectEnvelope(response, 'rate_limited');
    const left = Math.ceil((windowStart.getTime() + MINUTE_MS - now().getTime()) / SECOND_MS);
    expect(response.headers.get('retry-after')).toBe(String(left));
    expect(await uploadsOf(user.id)).toEqual([]);
  });

  it('the url, fields and key appear in no log line', async () => {
    const { auth } = await member();
    const ticket = await expectTicket(await createUpload(AVATAR_JPEG, { auth }));
    const signature = ticket.fields['X-Amz-Signature'];
    const policy = ticket.fields['Policy'];
    if (signature === undefined || policy === undefined) {
      throw new Error('The ticket carries no signed policy.');
    }
    // The always-on scan looks for these too, and for X-Amz-Signature, after the test.
    registerScanValue(ticket.key);
    registerScanValue(signature);
    registerScanValue(policy);
    expect(testApp.logs.length).toBeGreaterThan(0);
    for (const line of testApp.logs) {
      expect(line.raw).not.toContain(ticket.key);
      expect(line.raw).not.toContain('incoming/');
      expect(line.raw).not.toContain('X-Amz-Signature');
      expect(line.raw).not.toContain(signature);
      expect(line.raw).not.toContain(policy);
      expect(line.raw).not.toContain(ticket.url);
    }
  });
});

describe('POST /v1/uploads for posts', () => {
  withFeedOpen();

  const POST_PHOTO = { kind: 'photo', purpose: 'post', contentType: 'image/jpeg', size: 500_000 };
  const POST_VIDEO = { kind: 'video', purpose: 'post', contentType: 'video/mp4', size: 5_000_000 };
  const PHONE_VIDEO_LIMIT = 62_914_560;
  const WEB_VIDEO_LIMIT = 262_144_000;

  /** A finished account `days` old, signed in by bearer (`ios`) and by cookie (`web`). */
  async function aged(days: number) {
    const createdAt = ago(days * DAY_MS);
    const user = await insertUser(testApp.deps.db, { createdAt, onboardedAt: createdAt });
    const auth = await signIn(testApp.deps.db, user, 'bearer');
    const cookie = await signIn(testApp.deps.db, user, 'cookie');
    return { user, auth, cookie };
  }

  /** `count` rows of the user, the oldest at `oldest` and one a minute after it. */
  async function rows(
    userId: string,
    oldest: Date,
    count: number,
    overrides: Partial<NewUploadRow> = {},
  ): Promise<void> {
    const values = Array.from({ length: count }, (_, index) => {
      const createdAt = new Date(oldest.getTime() + index * MINUTE_MS);
      return makeUpload({ userId, createdAt, id: idAt(createdAt), purpose: 'post', ...overrides });
    });
    await testApp.deps.db.insert(uploads).values(values);
  }

  async function turnOff(key: 'uploads_open' | 'web_video_open'): Promise<void> {
    await testApp.deps.db.execute(sql`update app_flags set enabled = false where key = ${key}`);
    flagsOf(testApp.deps).invalidate();
  }

  it('post at onboarding step issues is 403 onboarding_incomplete', async () => {
    const { user, auth } = await member({ onboardingStep: 'issues', onboardedAt: null });
    await expectEnvelope(await createUpload(POST_PHOTO, { auth }), 'onboarding_incomplete');
    await expectEnvelope(await createUpload(POST_VIDEO, { auth }), 'onboarding_incomplete');
    expect(await uploadsOf(user.id)).toEqual([]);
    // An avatar is still allowed at that step.
    await expectTicket(await createUpload(AVATAR_JPEG, { auth }));
  });

  it('a post photo and a post video are issued once onboarding is done', async () => {
    const { user, auth } = await aged(30);
    const photo = await expectTicket(await createUpload(POST_PHOTO, { auth }));
    expect(photo.maxBytes).toBe(PHOTO_LIMIT);
    const video = await expectTicket(await createUpload(POST_VIDEO, { auth }));
    expect(video.key).toBe(`incoming/${user.id}/${video.uploadId}.mp4`);
    const stored = await uploadsOf(user.id);
    expect(stored.map((row) => [row.purpose, row.kind, row.declaredBytes])).toEqual([
      ['post', 'photo', 500_000],
      ['post', 'video', 5_000_000],
    ]);
  });

  it('a web video of 200,000,000 bytes succeeds and an ios one is 422 upload_too_large', async () => {
    const { user, auth, cookie } = await aged(30);
    const web = await expectTicket(
      await createUpload({ ...POST_VIDEO, size: 200_000_000 }, { auth: cookie }),
    );
    expect(web.maxBytes).toBe(WEB_VIDEO_LIMIT);
    const body = await expectEnvelope(
      await createUpload({ ...POST_VIDEO, size: 200_000_000 }, { auth }),
      'upload_too_large',
    );
    expect(body.error.fields).toEqual({ size: 'out_of_range' });
    const ios = await expectTicket(await createUpload(POST_VIDEO, { auth }));
    expect(ios.maxBytes).toBe(PHONE_VIDEO_LIMIT);
    const stored = await uploadsOf(user.id);
    expect(stored.map((row) => [row.platform, row.maxBytes])).toEqual([
      ['web', WEB_VIDEO_LIMIT],
      ['ios', PHONE_VIDEO_LIMIT],
    ]);
  });

  it('60 MiB is accepted from android and 60 MiB plus 1 byte is refused', async () => {
    const { user, auth } = await aged(30);
    const client = 'android/1.4.0';
    const ticket = await expectTicket(
      await createUpload({ ...POST_VIDEO, size: PHONE_VIDEO_LIMIT }, { auth, client }),
    );
    expect(ticket.maxBytes).toBe(PHONE_VIDEO_LIMIT);
    await expectEnvelope(
      await createUpload({ ...POST_VIDEO, size: PHONE_VIDEO_LIMIT + 1 }, { auth, client }),
      'upload_too_large',
    );
    expect(await uploadsOf(user.id)).toHaveLength(1);
  });

  it('250 MiB from web and 250 MiB plus 1 byte refused', async () => {
    const { user, cookie } = await aged(30);
    // The bare value `web` counts as web.
    for (const client of ['web/1.4.0', 'web']) {
      const ticket = await expectTicket(
        await createUpload({ ...POST_VIDEO, size: WEB_VIDEO_LIMIT }, { auth: cookie, client }),
      );
      expect(ticket.maxBytes).toBe(WEB_VIDEO_LIMIT);
      await expectEnvelope(
        await createUpload({ ...POST_VIDEO, size: WEB_VIDEO_LIMIT + 1 }, { auth: cookie, client }),
        'upload_too_large',
      );
    }
    // A photo keeps its own limit on the web.
    await expectEnvelope(
      await createUpload({ ...POST_PHOTO, size: PHOTO_LIMIT + 1 }, { auth: cookie }),
      'upload_too_large',
    );
    expect(await uploadsOf(user.id)).toHaveLength(2);
  });

  it('uploads_open off is 403 uploads_paused for every purpose', async () => {
    const { user, auth, cookie } = await aged(30);
    await turnOff('uploads_open');
    for (const body of [AVATAR_JPEG, POST_PHOTO, POST_VIDEO]) {
      await expectEnvelope(await createUpload(body, { auth }), 'uploads_paused');
      await expectEnvelope(await createUpload(body, { auth: cookie }), 'uploads_paused');
    }
    expect(await uploadsOf(user.id)).toEqual([]);
  });

  it('web_video_open off refuses a web video and accepts a phone video and a web photo', async () => {
    const { user, auth, cookie } = await aged(30);
    await turnOff('web_video_open');
    await expectEnvelope(await createUpload(POST_VIDEO, { auth: cookie }), 'web_video_paused');
    await expectEnvelope(
      await createUpload(POST_VIDEO, { auth: cookie, client: 'web' }),
      'web_video_paused',
    );
    await expectTicket(await createUpload(POST_VIDEO, { auth }));
    await expectTicket(await createUpload(POST_VIDEO, { auth, client: 'android/1.4.0' }));
    await expectTicket(await createUpload(POST_PHOTO, { auth: cookie }));
    expect((await uploadsOf(user.id)).map((row) => [row.platform, row.kind])).toEqual([
      ['ios', 'video'],
      ['android', 'video'],
      ['web', 'photo'],
    ]);
  });

  it("a 3-day-old account's fourth video in 24 hours is 429", async () => {
    const { user, auth } = await aged(3);
    await rows(user.id, ago(DAY_MS - 10 * SECOND_MS), 3, {
      kind: 'video',
      contentType: 'video/mp4',
    });
    const response = await createUpload(POST_VIDEO, { auth });
    await expectEnvelope(response, 'daily_limit_reached');
    expect(response.headers.get('retry-after')).toBe('10');
    expect(await uploadsOf(user.id)).toHaveLength(3);
    // A photo is counted apart.
    await expectTicket(await createUpload(POST_PHOTO, { auth }));
    // Once the oldest is 24 hours old, the video is issued.
    testApp.deps.clock.advance(11 * SECOND_MS);
    await expectTicket(await createUpload(POST_VIDEO, { auth }));
  });

  it("an established account's eleventh video is 429", async () => {
    const { user, auth } = await aged(30);
    await rows(user.id, ago(HOUR_MS), 9, { kind: 'video', contentType: 'video/mp4' });
    await expectTicket(await createUpload(POST_VIDEO, { auth }));
    const response = await createUpload(POST_VIDEO, { auth });
    await expectEnvelope(response, 'daily_limit_reached');
    expect(response.headers.get('retry-after')).toBe(String((DAY_MS - HOUR_MS) / SECOND_MS));
    expect(await uploadsOf(user.id)).toHaveLength(10);
  });

  it('the 51st photo of a new account and the 201st of an established one are 429', async () => {
    const young = await aged(3);
    await rows(young.user.id, ago(2 * HOUR_MS), 49);
    await expectTicket(await createUpload(POST_PHOTO, { auth: young.auth }));
    await expectEnvelope(
      await createUpload(POST_PHOTO, { auth: young.auth }),
      'daily_limit_reached',
    );
    expect(await uploadsOf(young.user.id)).toHaveLength(50);

    const established = await aged(30);
    await rows(established.user.id, ago(4 * HOUR_MS), 199);
    await expectTicket(await createUpload(POST_PHOTO, { auth: established.auth }));
    await expectEnvelope(
      await createUpload(POST_PHOTO, { auth: established.auth }),
      'daily_limit_reached',
    );
    expect(await uploadsOf(established.user.id)).toHaveLength(200);
  });

  it('declared bytes over the quota are 429', async () => {
    const { user, auth } = await aged(3);
    // 300 MiB minus 10 bytes declared already.
    await rows(user.id, ago(HOUR_MS), 2, { declaredBytes: 157_286_395 });
    await expectEnvelope(
      await createUpload({ ...POST_PHOTO, size: 11 }, { auth }),
      'daily_limit_reached',
    );
    await expectTicket(await createUpload({ ...POST_PHOTO, size: 10 }, { auth }));
    await expectEnvelope(
      await createUpload({ ...POST_PHOTO, size: 1 }, { auth }),
      'daily_limit_reached',
    );
    expect(await uploadsOf(user.id)).toHaveLength(3);
  });

  it('avatar uploads count toward the quota', async () => {
    const { user, auth } = await aged(3);
    await rows(user.id, ago(2 * HOUR_MS), 30);
    // Alone, thirty post photos leave room under the 50 of a new account.
    await expectTicket(await createUpload(POST_PHOTO, { auth }));
    await rows(user.id, ago(HOUR_MS), 19, { purpose: 'avatar' });
    await expectEnvelope(await createUpload(POST_PHOTO, { auth }), 'daily_limit_reached');
    await expectEnvelope(await createUpload(AVATAR_JPEG, { auth }), 'daily_limit_reached');
    expect(await uploadsOf(user.id)).toHaveLength(50);
  });

  it('a marker key and URL appear in no log line', async () => {
    const { auth, cookie } = await aged(30);
    for (const options of [{ auth }, { auth: cookie }]) {
      const ticket = await expectTicket(await createUpload(POST_VIDEO, options));
      const signature = ticket.fields['X-Amz-Signature'];
      if (signature === undefined) {
        throw new Error('The ticket carries no signed policy.');
      }
      registerScanValue(ticket.key);
      registerScanValue(signature);
      for (const line of testApp.logs) {
        expect(line.raw).not.toContain(ticket.key);
        expect(line.raw).not.toContain('incoming/');
        expect(line.raw).not.toContain(signature);
        expect(line.raw).not.toContain(ticket.url);
      }
    }
    expect(testApp.logs.length).toBeGreaterThan(0);
  });
});

describe('POST /v1/uploads for messages', () => {
  const MESSAGE_PHOTO = {
    kind: 'photo',
    purpose: 'message',
    contentType: 'image/jpeg',
    size: 500_000,
  };

  /** A finished account `days` old, signed in by bearer (`ios`). */
  async function aged(days: number) {
    const createdAt = ago(days * DAY_MS);
    const user = await insertUser(testApp.deps.db, { createdAt, onboardedAt: createdAt });
    const auth = await signIn(testApp.deps.db, user, 'bearer');
    return { user, auth };
  }

  it('a message photo ticket follows the photo limits', async () => {
    const { user, auth } = await aged(30);
    const ticket = await expectTicket(await createUpload(MESSAGE_PHOTO, { auth }));
    expect(ticket.key).toBe(`incoming/${user.id}/${ticket.uploadId}.jpg`);
    expect(ticket.maxBytes).toBe(PHOTO_LIMIT);
    const [row] = await uploadsOf(user.id);
    expect(row?.purpose).toBe('message');
    expect(row?.kind).toBe('photo');
    expect(row?.maxBytes).toBe(8_388_608);
    expect(row?.consumedAt).toBeNull();

    const bytes = filledBytes(500_000);
    const posted = await uploadWithPolicy(ticket, bytes, 'image/jpeg');
    expect(posted.status).toBeGreaterThanOrEqual(200);
    expect(posted.status).toBeLessThan(300);
    expect((await getTestObject('media', ticket.key))?.length).toBe(bytes.length);

    // The store refuses a file over maxBytes and another content type.
    const second = await expectTicket(await createUpload(MESSAGE_PHOTO, { auth }));
    const tooBig = await uploadWithPolicy(second, filledBytes(PHOTO_LIMIT + 1), 'image/jpeg');
    expect(tooBig.status).toBeGreaterThanOrEqual(400);
    const wrongType = await uploadWithPolicy(second, filledBytes(1_000), 'image/png');
    expect(wrongType.status).toBeGreaterThanOrEqual(400);
    expect(await getTestObject('media', second.key)).toBeNull();
  });

  it('a message video is refused', async () => {
    const { user, auth } = await aged(30);
    const body = await expectEnvelope(
      await createUpload(
        { kind: 'video', purpose: 'message', contentType: 'video/mp4', size: 500_000 },
        { auth },
      ),
      'invalid_request',
    );
    expect(body.error.fields).toEqual({ kind: 'not_allowed' });
    expect(await uploadsOf(user.id)).toEqual([]);
  });

  it('8,388,609 bytes is 422 upload_too_large', async () => {
    const { user, auth } = await aged(30);
    await expectTicket(await createUpload({ ...MESSAGE_PHOTO, size: PHOTO_LIMIT }, { auth }));
    await expectEnvelope(
      await createUpload({ ...MESSAGE_PHOTO, size: PHOTO_LIMIT + 1 }, { auth }),
      'upload_too_large',
    );
    expect(await uploadsOf(user.id)).toHaveLength(1);
  });

  it('image/heic is 400', async () => {
    const { user, auth } = await aged(30);
    const body = await expectEnvelope(
      await createUpload({ ...MESSAGE_PHOTO, contentType: 'image/heic' }, { auth }),
      'invalid_request',
    );
    expect(Object.keys(body.error.fields)).toEqual(['contentType']);
    expect(await uploadsOf(user.id)).toEqual([]);
  });

  it('before sign-up ends it is 403 onboarding_incomplete', async () => {
    const { user, auth } = await member({ onboardingStep: 'location', onboardedAt: null });
    await expectEnvelope(await createUpload(MESSAGE_PHOTO, { auth }), 'onboarding_incomplete');
    expect(await uploadsOf(user.id)).toEqual([]);
  });

  it('uploads_open off refuses it', async () => {
    const { user, auth } = await aged(30);
    await testApp.deps.db.execute(
      sql`update app_flags set enabled = false where key = 'uploads_open'`,
    );
    flagsOf(testApp.deps).invalidate();
    await expectEnvelope(await createUpload(MESSAGE_PHOTO, { auth }), 'uploads_paused');
    expect(await uploadsOf(user.id)).toEqual([]);
  });

  itWithFeedOpen('message photos count toward the daily photo quota', async () => {
    const { user, auth } = await aged(3);
    // 49 post photos and 1 message photo today.
    const values = Array.from({ length: 50 }, (_, index) => {
      const createdAt = new Date(ago(2 * HOUR_MS).getTime() + index * MINUTE_MS);
      return makeUpload({
        userId: user.id,
        createdAt,
        id: idAt(createdAt),
        purpose: index === 49 ? 'message' : 'post',
      });
    });
    await testApp.deps.db.insert(uploads).values(values);
    await expectEnvelope(await createUpload(MESSAGE_PHOTO, { auth }), 'daily_limit_reached');
    await expectEnvelope(
      await createUpload({ ...MESSAGE_PHOTO, purpose: 'post' }, { auth }),
      'daily_limit_reached',
    );
    expect(await uploadsOf(user.id)).toHaveLength(50);
  });
});

describe('POST /v1/uploads, person_photo', () => {
  const PERSON_PHOTO = {
    kind: 'photo',
    purpose: 'person_photo',
    contentType: 'image/jpeg',
    size: 500_000,
  };

  /** A finished account that owns a claimed person, signed in by bearer (`ios`). */
  async function claimedOwner() {
    const signedIn = await member();
    await insertPerson(testApp.deps.db, { claimedBy: signedIn.user.id });
    return signedIn;
  }

  it('a person_photo ticket for the claimed owner succeeds', async () => {
    const { user, auth } = await claimedOwner();
    const ticket = await expectTicket(await createUpload(PERSON_PHOTO, { auth }));
    expect(ticket.key).toBe(`incoming/${user.id}/${ticket.uploadId}.jpg`);
    expect(ticket.maxBytes).toBe(PHOTO_LIMIT);
    const [row] = await uploadsOf(user.id);
    expect(row?.purpose).toBe('person_photo');
    expect(row?.kind).toBe('photo');
    expect(row?.platform).toBe('ios');
    expect(row?.consumedAt).toBeNull();
  });

  it('a non-owner gets 403 forbidden', async () => {
    const { user, auth } = await member();
    // Someone else owns this person.
    const other = await insertUser(testApp.deps.db);
    await insertPerson(testApp.deps.db, { claimedBy: other.id });
    await expectEnvelope(await createUpload(PERSON_PHOTO, { auth }), 'forbidden');
    expect(await uploadsOf(user.id)).toEqual([]);
  });

  it('an admin who owns no claimed person gets 403 forbidden', async () => {
    const { user, auth } = await member({ role: 'admin', email: 'admin@example.test' });
    await expectEnvelope(await createUpload(PERSON_PHOTO, { auth }), 'forbidden');
    expect(await uploadsOf(user.id)).toEqual([]);
  });

  it('issueUploadTicket gives the same ticket shape as the route', async () => {
    const { user, auth } = await claimedOwner();
    const routed = await expectTicket(await createUpload(PERSON_PHOTO, { auth }));
    const direct = await issueUploadTicket(testApp.deps, {
      userId: user.id,
      body: { kind: 'photo', purpose: 'person_photo', contentType: 'image/jpeg', size: 500_000 },
      now: now(),
    });
    expect(UploadTicketSchema.parse(direct)).toEqual(direct);
    expect(Object.keys(direct).sort()).toEqual(Object.keys(routed).sort());
    expect(direct.key).toBe(`incoming/${user.id}/${direct.uploadId}.jpg`);
    expect(direct.method).toBe(routed.method);
    expect(direct.maxBytes).toBe(routed.maxBytes);
    expect(Object.keys(direct.fields).sort()).toEqual(Object.keys(routed.fields).sort());
    expect(direct.expiresAt).toBe(routed.expiresAt);
    const rows = await uploadsOf(user.id);
    expect(rows.map((row) => row.purpose)).toEqual(['person_photo', 'person_photo']);
    // A caller with no platform is the admin web app.
    expect(rows.find((row) => row.id === direct.uploadId)?.platform).toBe('web');
  });

  it('a person_photo video gets 400', async () => {
    const { user, auth } = await claimedOwner();
    const body = await expectEnvelope(
      await createUpload(
        { kind: 'video', purpose: 'person_photo', contentType: 'video/mp4', size: 500_000 },
        { auth },
      ),
      'invalid_request',
    );
    expect(body.error.fields).toEqual({ kind: 'not_allowed' });
    expect(await uploadsOf(user.id)).toEqual([]);
  });

  it('before onboarding is done gets 403 onboarding_incomplete', async () => {
    const { user, auth } = await member({ onboardingStep: 'location', onboardedAt: null });
    await insertPerson(testApp.deps.db, { claimedBy: user.id });
    await expectEnvelope(await createUpload(PERSON_PHOTO, { auth }), 'onboarding_incomplete');
    expect(await uploadsOf(user.id)).toEqual([]);
  });
});
