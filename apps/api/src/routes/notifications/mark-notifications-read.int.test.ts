import {
  declarations,
  insertNotificationRows,
  notifications,
  publicDeclarationRow,
  users,
} from '@citizenrun/db';
import type { NotificationRow } from '@citizenrun/db';
import {
  captureOsEvents,
  idAt,
  insertDeclaration,
  insertNotification,
  insertOffice,
  insertRateCounter,
  insertUser,
  itWithFeedOpen,
} from '@citizenrun/db/testing';
import type { OsEventCapture } from '@citizenrun/db/testing';
import {
  ERROR_CODES,
  ErrorEnvelopeSchema,
  MarkNotificationsReadResponseSchema,
  MeSchema,
  NotificationsPageSchema,
  newId,
} from '@citizenrun/shared';
import type { ErrorCode } from '@citizenrun/shared';
import { asc, eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { signIn } from '../../testing/auth.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import type { TestAuth, TestRequestOptions, TestResponse } from '../../testing/request.ts';

// E-NOTIF-02: TEST-api-NOTIF and TEST-notify-grouping's unread case for POST /v1/notifications/read.
const PATH = '/v1/notifications/read';
const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const FOREIGN_ORIGIN = 'https://evil.example.test';
// notifications: 120 a minute per user.
const NOTIFICATION_CALLS_PER_MINUTE = 120;

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp();
});

function db() {
  return testApp.deps.db;
}

/** `hour:minute` UTC on the day `daysAgo` days before the clock's UTC day. */
function dayAt(daysAgo: number, hour = 10, minute = 0): Date {
  const midnight = Math.floor(testApp.deps.clock.now().getTime() / DAY_MS) * DAY_MS;
  return new Date(midnight - daysAgo * DAY_MS + hour * HOUR_MS + minute * MINUTE_MS);
}

async function user(kind: 'bearer' | 'cookie' = 'bearer') {
  const row = await insertUser(db());
  return { id: row.id, auth: await signIn(db(), row, kind) };
}

function notice(
  userId: string,
  createdAt: Date,
  groupKey: string | null = null,
): Promise<NotificationRow> {
  return insertNotification(db(), { userId, type: 'follow', target: null, groupKey, createdAt });
}

function mark(
  auth: TestAuth | null,
  body: unknown,
  options: Omit<TestRequestOptions, 'auth' | 'body'> = {},
): Promise<TestResponse> {
  return testApp.request.post(PATH, { auth, body, ...options });
}

async function unreadOf(response: TestResponse): Promise<number> {
  expect(response.status).toBe(200);
  return MarkNotificationsReadResponseSchema.strict().parse(await response.json()).unread;
}

/** The ids of the user's rows still unread, oldest first. */
async function unreadIds(userId: string): Promise<string[]> {
  const rows = await db()
    .select({ id: notifications.id, readAt: notifications.readAt })
    .from(notifications)
    .where(eq(notifications.userId, userId))
    .orderBy(asc(notifications.id));
  return rows.filter((row) => row.readAt === null).map((row) => row.id);
}

async function expectEnvelope(response: TestResponse, code: ErrorCode) {
  expect(response.status).toBe(ERROR_CODES[code].status);
  expect(response.headers.get('x-request-id')).toMatch(UUID_PATTERN);
  const body = ErrorEnvelopeSchema.strict().parse(await response.json());
  expect(body.error.code).toBe(code);
  expect(body.error.message).toBe(ERROR_CODES[code].message);
  return body;
}

/** A viewer with three unread rows on three days. */
async function threeDays() {
  const viewer = await user();
  const rows = [await notice(viewer.id, dayAt(3)), await notice(viewer.id, dayAt(2))];
  rows.push(await notice(viewer.id, dayAt(1)));
  return { viewer, ids: rows.map((row) => row.id) };
}

describe('POST /v1/notifications/read', () => {
  it('ok', async () => {
    const { viewer, ids } = await threeDays();
    const response = await mark(viewer.auth, { ids: [ids[0]] });
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await unreadOf(response)).toBe(2);
  });

  it('upTo marks older rows and leaves newer ones', async () => {
    const { viewer, ids } = await threeDays();
    expect(await unreadOf(await mark(viewer.auth, { upTo: ids[1] }))).toBe(1);
    expect(await unreadIds(viewer.id)).toEqual([ids[2]]);
    const [row] = await db()
      .select()
      .from(notifications)
      .where(eq(notifications.id, ids[0] ?? ''));
    expect(row?.readAt?.getTime()).toBe(testApp.deps.clock.now().getTime());
  });

  it('ids with a group head marks the whole group of that day and no other', async () => {
    const viewer = await user();
    const groupKey = `follow:${newId()}`;
    const previousDay = await notice(viewer.id, dayAt(2, 23), groupKey);
    const first = await notice(viewer.id, dayAt(1, 8), groupKey);
    const head = await notice(viewer.id, dayAt(1, 9), groupKey);
    const otherGroup = await notice(viewer.id, dayAt(1, 10), `follow:${newId()}`);
    const single = await notice(viewer.id, dayAt(1, 11));
    expect(await unreadOf(await mark(viewer.auth, { ids: [head.id] }))).toBe(3);
    expect(await unreadIds(viewer.id)).toEqual([previousDay.id, otherGroup.id, single.id]);
    // Any row of a group marks its group: here the oldest row of the same day's group.
    expect(await unreadOf(await mark(viewer.auth, { ids: [first.id, single.id] }))).toBe(2);
    expect(await unreadIds(viewer.id)).toEqual([previousDay.id, otherGroup.id]);
  });

  itWithFeedOpen('one like of a post marks the likes of that day', async () => {
    const viewer = await user();
    const groupKey = `like:${newId()}`;
    const like = (createdAt: Date) =>
      insertNotification(db(), {
        userId: viewer.id,
        type: 'like',
        target: null,
        groupKey,
        createdAt,
      });
    const previousDay = await like(dayAt(2, 23));
    await like(dayAt(1, 8));
    const head = await like(dayAt(1, 9));
    const followed = await notice(viewer.id, dayAt(1, 10));
    expect(await unreadOf(await mark(viewer.auth, { ids: [head.id] }))).toBe(2);
    expect(await unreadIds(viewer.id)).toEqual([previousDay.id, followed.id]);
  });

  it("another user's id changes nothing", async () => {
    const viewer = await user();
    const other = await user();
    const groupKey = `follow:${newId()}`;
    const mine = await notice(viewer.id, dayAt(1, 8), groupKey);
    const theirs = await notice(other.id, dayAt(1, 9), groupKey);
    expect(await unreadOf(await mark(viewer.auth, { ids: [theirs.id, newId()] }))).toBe(1);
    expect(await unreadIds(viewer.id)).toEqual([mine.id]);
    expect(await unreadIds(other.id)).toEqual([theirs.id]);
    // upTo reaches only the caller's rows.
    expect(await unreadOf(await mark(viewer.auth, { upTo: theirs.id }))).toBe(0);
    expect(await unreadIds(other.id)).toEqual([theirs.id]);
  });

  it('unread is right after each call', async () => {
    const viewer = await user();
    const rows: NotificationRow[] = [];
    for (let index = 0; index < 5; index += 1) {
      rows.push(await notice(viewer.id, dayAt(1, 8 + index)));
    }
    expect(await unreadOf(await mark(viewer.auth, { ids: [rows[4]?.id] }))).toBe(4);
    expect(await unreadOf(await mark(viewer.auth, { upTo: rows[1]?.id }))).toBe(2);
    expect(await unreadOf(await mark(viewer.auth, { upTo: rows[4]?.id }))).toBe(0);
  });

  it('GET /v1/me shows the same count', async () => {
    const { viewer, ids } = await threeDays();
    const unread = await unreadOf(await mark(viewer.auth, { ids: [ids[2]] }));
    const me = await testApp.request.get('/v1/me', { auth: viewer.auth });
    expect(me.status).toBe(200);
    expect(MeSchema.parse(await me.json()).unreadNotifications).toBe(unread);
    expect(unread).toBe(2);
  });

  it('an admin alert is not counted', async () => {
    const admin = await insertUser(db(), { role: 'admin' });
    const auth = await signIn(db(), admin, 'bearer');
    const row = await notice(admin.id, dayAt(2));
    await insertNotification(db(), {
      userId: admin.id,
      type: 'admin_alert',
      target: null,
      createdAt: dayAt(1),
    });
    expect(await unreadOf(await mark(auth, { ids: [row.id] }))).toBe(0);
  });

  it('a row Activity no longer lists leaves unread at 0 once the list is read', async () => {
    const viewer = await user();
    const declarer = await insertUser(db());
    const seat = await insertOffice(db());
    const declaration = await insertDeclaration(db(), {
      userId: declarer.id,
      officeId: seat.id,
      public: true,
    });
    await db().transaction((tx) =>
      insertNotificationRows(tx, [
        {
          ...publicDeclarationRow({
            declarationId: declaration.id,
            officeId: seat.id,
            declarerId: declarer.id,
          }),
          id: idAt(dayAt(2)),
          userId: viewer.id,
        },
      ]),
    );
    const row = await notice(viewer.id, dayAt(1));
    // The runner withdraws before the viewer opens Activity.
    await db()
      .update(declarations)
      .set({ endedAt: testApp.deps.clock.now() })
      .where(eq(declarations.id, declaration.id));
    const listed = await testApp.request.get('/v1/notifications', { auth: viewer.auth });
    expect(listed.status).toBe(200);
    const page = NotificationsPageSchema.parse(await listed.json());
    expect(page.items.map((item) => item.type)).not.toContain('public_declaration');
    expect(await unreadOf(await mark(viewer.auth, { ids: [row.id] }))).toBe(0);
    const me = await testApp.request.get('/v1/me', { auth: viewer.auth });
    expect(MeSchema.parse(await me.json()).unreadNotifications).toBe(0);
  });

  it('both keys or neither gives 400', async () => {
    const { viewer, ids } = await threeDays();
    const both = await expectEnvelope(
      await mark(viewer.auth, { upTo: ids[2], ids: [ids[0]] }),
      'invalid_request',
    );
    expect(both.error.fields).toHaveProperty('upTo');
    const neither = await expectEnvelope(await mark(viewer.auth, {}), 'invalid_request');
    expect(neither.error.fields).toHaveProperty('upTo');
    expect(await unreadIds(viewer.id)).toEqual(ids);
  });

  it('more than 50 ids gives 400', async () => {
    const { viewer, ids } = await threeDays();
    const many = Array.from({ length: 51 }, () => newId());
    const body = await expectEnvelope(await mark(viewer.auth, { ids: many }), 'invalid_request');
    expect(body.error.fields).toHaveProperty('ids');
    expect(await unreadIds(viewer.id)).toEqual(ids);
  });

  it('rejects invalid input', async () => {
    const { viewer, ids } = await threeDays();
    const cases: [unknown, string][] = [
      [{ upTo: 'not-a-uuid' }, 'upTo'],
      [{ upTo: 7 }, 'upTo'],
      [{ ids: [] }, 'ids'],
      [{ ids: ['not-a-uuid'] }, 'ids.0'],
      [{ ids: 'x' }, 'ids'],
    ];
    for (const [body, field] of cases) {
      const envelope = await expectEnvelope(await mark(viewer.auth, body), 'invalid_request');
      expect(envelope.error.fields, JSON.stringify(body)).toHaveProperty([field]);
    }
    const malformed = await testApp.request.post(PATH, {
      auth: viewer.auth,
      headers: { 'Content-Type': 'application/json' },
    });
    expect(malformed.status).toBe(400);
    expect(await unreadIds(viewer.id)).toEqual(ids);
  });

  it('envelope on every error', async () => {
    await expectEnvelope(await mark(null, { upTo: newId() }), 'unauthenticated');
    const viewer = await user();
    await expectEnvelope(await mark(viewer.auth, {}), 'invalid_request');
    const cookie = await user('cookie');
    await expectEnvelope(
      await mark(cookie.auth, { upTo: newId() }, { origin: FOREIGN_ORIGIN }),
      'origin_rejected',
    );
  });

  it('a suspended viewer gets 403 account_suspended', async () => {
    const { viewer, ids } = await threeDays();
    await db()
      .update(users)
      .set({ status: 'suspended', suspendedAt: testApp.deps.clock.now(), suspendedReason: 'other' })
      .where(eq(users.id, viewer.id));
    await expectEnvelope(await mark(viewer.auth, { upTo: ids[2] }), 'account_suspended');
    expect(await unreadIds(viewer.id)).toEqual(ids);
  });

  it('checks origin on cookie writes', async () => {
    const viewer = await user('cookie');
    const rows = [await notice(viewer.id, dayAt(1)), await notice(viewer.id, dayAt(1, 11))];
    const ids = rows.map((row) => row.id);
    const body = { upTo: ids[1] };
    await expectEnvelope(await mark(viewer.auth, body, { origin: null }), 'origin_rejected');
    await expectEnvelope(
      await mark(viewer.auth, body, { origin: FOREIGN_ORIGIN }),
      'origin_rejected',
    );
    await expectEnvelope(
      await mark(viewer.auth, body, {
        client: 'ios/1.4.0',
        origin: testApp.deps.env.PUBLIC_URL,
      }),
      'origin_rejected',
    );
    expect(await unreadIds(viewer.id)).toEqual(ids);
    // The same request with a bearer token and no Origin is allowed.
    const bearer = await signIn(db(), { id: viewer.id }, 'bearer');
    expect(await unreadOf(await mark(bearer, body, { origin: null }))).toBe(0);
  });

  it('requires a session', async () => {
    const { viewer, ids } = await threeDays();
    await expectEnvelope(await mark(null, { upTo: ids[2] }), 'unauthenticated');
    const now = testApp.deps.clock.now().getTime();
    const expired = await signIn(db(), { id: viewer.id }, 'bearer', {
      authenticatedAt: new Date(now - 100 * DAY_MS),
      expiresAt: new Date(now - MINUTE_MS),
    });
    await expectEnvelope(await mark(expired, { upTo: ids[2] }), 'unauthenticated');
    expect(await unreadIds(viewer.id)).toEqual(ids);
  });

  it('rate-limited', async () => {
    const { viewer } = await threeDays();
    const now = testApp.deps.clock.now();
    const windowStart = new Date(Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS);
    await insertRateCounter(db(), {
      key: `u:${viewer.id}:notif:1m`,
      windowStart,
      count: NOTIFICATION_CALLS_PER_MINUTE,
    });
    const response = await mark(viewer.auth, { upTo: newId() });
    await expectEnvelope(response, 'rate_limited');
    const left = Math.ceil((windowStart.getTime() + MINUTE_MS - now.getTime()) / SECOND_MS);
    expect(response.headers.get('retry-after')).toBe(String(left));
  });

  it('repeat is safe', async () => {
    const { viewer, ids } = await threeDays();
    expect(await unreadOf(await mark(viewer.auth, { ids: [ids[1]] }))).toBe(2);
    const [first] = await db()
      .select()
      .from(notifications)
      .where(eq(notifications.id, ids[1] ?? ''));
    testApp.deps.clock.advance(MINUTE_MS);
    expect(await unreadOf(await mark(viewer.auth, { ids: [ids[1]] }))).toBe(2);
    const [again] = await db()
      .select()
      .from(notifications)
      .where(eq(notifications.id, ids[1] ?? ''));
    // The row keeps the time it was first read.
    expect(again?.readAt).toEqual(first?.readAt);
  });
});

// E-14: the viewer's other devices move their Activity badge (D-234).
describe('POST /v1/notifications/read live events', () => {
  let capture: OsEventCapture;

  beforeEach(async () => {
    capture = await captureOsEvents(db());
  });

  afterEach(async () => {
    await capture.stop();
  });

  async function settle(): Promise<void> {
    await capture.flush();
    capture.clear();
  }

  it('marking read with upTo sends notification to the viewer', async () => {
    const { viewer, ids } = await threeDays();
    const bystander = await user();
    await notice(bystander.id, dayAt(1));
    await settle();

    expect(await unreadOf(await mark(viewer.auth, { upTo: ids[1] }))).toBe(1);

    await capture.flush();
    expect(capture.events).toStrictEqual([{ u: viewer.id, t: 'notification' }]);
  });

  it('marking read with ids sends notification to the viewer', async () => {
    const { viewer, ids } = await threeDays();
    await settle();

    expect(await unreadOf(await mark(viewer.auth, { ids: [ids[2]] }))).toBe(2);

    await capture.flush();
    expect(capture.events).toStrictEqual([{ u: viewer.id, t: 'notification' }]);
  });

  it('a request that changes no row still sends notification', async () => {
    const viewer = await user();
    await settle();

    expect(await unreadOf(await mark(viewer.auth, { ids: [newId()] }))).toBe(0);

    await capture.flush();
    expect(capture.events).toStrictEqual([{ u: viewer.id, t: 'notification' }]);
  });

  it('an invalid body sends nothing', async () => {
    const { viewer, ids } = await threeDays();
    await settle();

    const response = await mark(viewer.auth, { upTo: ids[0], ids: [ids[1]] });

    await expectEnvelope(response, 'invalid_request');
    await capture.flush();
    expect(capture.events).toEqual([]);
    expect(await unreadIds(viewer.id)).toEqual(ids);
  });
});
