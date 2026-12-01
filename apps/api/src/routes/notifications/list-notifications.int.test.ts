import {
  accountNoticeRow,
  deadlineChangedRow,
  deadlineReminderRow,
  declarations,
  elections,
  insertNotificationRows,
  notifications,
  offices,
  publicDeclarationRow,
} from '@citizenrun/db';
import type { NotificationRowInput } from '@citizenrun/db';
import {
  idAt,
  insertDeclaration,
  insertElection,
  insertJurisdiction,
  insertOffice,
  insertRateCounter,
  insertUser,
} from '@citizenrun/db/testing';
import {
  ERROR_CODES,
  ErrorEnvelopeSchema,
  NotificationsPageSchema,
  newId,
} from '@citizenrun/shared';
import type { ErrorCode, NotificationView, NotificationsPage } from '@citizenrun/shared';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { signIn } from '../../testing/auth.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import type { TestAuth, TestResponse } from '../../testing/request.ts';

// E-NOTIF-01: TEST-api-NOTIF and TEST-notify-grouping for GET /v1/notifications. Rows are written
// with the storage builders and the one insert, as the jobs write them.
const PATH = '/v1/notifications';
const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const UUIDS = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;
const INSTANTS = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z/g;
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
  const now = testApp.deps.clock.now().getTime();
  const midnight = Math.floor(now / DAY_MS) * DAY_MS;
  return new Date(midnight - daysAgo * DAY_MS + hour * HOUR_MS + minute * MINUTE_MS);
}

function utcDate(at: Date): string {
  return at.toISOString().slice(0, 10);
}

async function user(overrides: Parameters<typeof insertUser>[1] = {}) {
  const row = await insertUser(db(), overrides);
  return { id: row.id, auth: await signIn(db(), row, 'bearer') };
}

/** Writes one row for `userId` with an id of the time `at`, through the jobs' one insert. */
async function write(
  userId: string,
  row: NotificationRowInput,
  at: Date,
  options: { read?: boolean } = {},
): Promise<string> {
  const id = idAt(at);
  await db().transaction((tx) => insertNotificationRows(tx, [{ ...row, id, userId }]));
  if (options.read === true) {
    await markRead(id);
  }
  return id;
}

async function markRead(id: string): Promise<void> {
  await db()
    .update(notifications)
    .set({ readAt: testApp.deps.clock.now() })
    .where(eq(notifications.id, id));
}

/** An office in a jurisdiction of the given zone. */
async function office(
  overrides: { title?: string; slug?: string; jurisdictionName?: string } = {},
  timezone: string | null = 'America/Chicago',
) {
  const jurisdiction = await insertJurisdiction(db(), {
    timezone,
    ...(overrides.jurisdictionName === undefined ? {} : { name: overrides.jurisdictionName }),
  });
  return insertOffice(db(), {
    jurisdictionId: jurisdiction.id,
    ...(overrides.title === undefined ? {} : { title: overrides.title }),
    ...(overrides.slug === undefined ? {} : { slug: overrides.slug }),
  });
}

function list(auth: TestAuth | null, query?: Record<string, string>): Promise<TestResponse> {
  return testApp.request.get(PATH, { auth, ...(query === undefined ? {} : { query }) });
}

async function page(auth: TestAuth, query?: Record<string, string>): Promise<NotificationsPage> {
  const response = await list(auth, query);
  expect(response.status).toBe(200);
  return NotificationsPageSchema.parse(await response.json());
}

async function expectEnvelope(response: TestResponse, code: ErrorCode) {
  expect(response.status).toBe(ERROR_CODES[code].status);
  expect(response.headers.get('x-request-id')).toMatch(UUID_PATTERN);
  const body = ErrorEnvelopeSchema.strict().parse(await response.json());
  expect(body.error.code).toBe(code);
  expect(body.error.message).toBe(ERROR_CODES[code].message);
  return body;
}

/** The body with every uuid and every ISO instant replaced, for an inline snapshot. */
function normalised(value: unknown): unknown {
  const text = JSON.stringify(value).replaceAll(UUIDS, '<uuid>').replaceAll(INSTANTS, '<instant>');
  return JSON.parse(text) as unknown;
}

function ofType<T extends NotificationView['type']>(
  views: readonly NotificationView[],
  type: T,
): Extract<NotificationView, { type: T }>[] {
  return views.filter((view): view is Extract<NotificationView, { type: T }> => view.type === type);
}

function noticeRow(recipientId: string, subjectId: string = newId()): NotificationRowInput {
  return accountNoticeRow({
    recipientId,
    kind: 'export_ready',
    subjectType: 'export',
    subjectId,
    utcDate: utcDate(testApp.deps.clock.now()),
  });
}

function changedRow(input: {
  officeId: string;
  declarationId: string;
  electionId?: string | null;
}): NotificationRowInput {
  const electionId = input.electionId ?? null;
  return deadlineChangedRow({
    targetType: electionId === null ? 'office' : 'election',
    targetId: electionId ?? input.officeId,
    officeId: input.officeId,
    declarationId: input.declarationId,
    bundleId: newId(),
    changes: [
      { field: 'fee_cents', old: 5000, new: 7500, formId: null },
      { field: 'closes_on', old: '2027-06-01', new: '2027-06-08', formId: null },
    ],
    utcDate: utcDate(testApp.deps.clock.now()),
  });
}

describe('GET /v1/notifications', () => {
  it('ok', async () => {
    const viewer = await user();
    const declarer = await user({ handle: 'fixture_declarer', name: 'Fixture Declarer' });
    const seat = await office({
      title: 'Fixture Seat',
      slug: 'fixture-seat',
      jurisdictionName: 'Fixture County',
    });
    const election = await insertElection(db(), { officeId: seat.id });
    const declaration = await insertDeclaration(db(), {
      userId: declarer.id,
      officeId: seat.id,
      public: true,
    });
    const own = await insertDeclaration(db(), { userId: viewer.id, officeId: seat.id });
    await write(viewer.id, noticeRow(viewer.id), dayAt(1, 9));
    await write(
      viewer.id,
      changedRow({ officeId: seat.id, declarationId: own.id, electionId: election.id }),
      dayAt(1, 10),
      { read: true },
    );
    await write(
      viewer.id,
      deadlineReminderRow({
        electionId: election.id,
        officeId: seat.id,
        declarationId: own.id,
        days: 14,
        threshold: 14,
        closesOn: '2027-06-01',
        closesTime: '17:00',
      }),
      dayAt(1, 11),
    );
    await write(
      viewer.id,
      publicDeclarationRow({
        declarationId: declaration.id,
        officeId: seat.id,
        declarerId: declarer.id,
      }),
      dayAt(1, 12),
    );
    const response = await list(viewer.auth);
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    const body = NotificationsPageSchema.parse(await response.json());
    expect(body.items.map((item) => item.type)).toEqual([
      'public_declaration',
      'deadline_reminder',
      'deadline_changed',
      'account_notice',
    ]);
    expect(body.pinned).toEqual([]);
    const warned = testApp.logs.filter((line) =>
      String(line.parsed['event']).startsWith('notifications.'),
    );
    expect(warned).toEqual([]);
    expect(normalised(body)).toMatchInlineSnapshot(`
      {
        "items": [
          {
            "actorCount": 1,
            "actors": [
              {
                "avatar": null,
                "claimedPerson": null,
                "handle": "fixture_declarer",
                "id": "<uuid>",
                "name": "Fixture Declarer",
                "viewer": {
                  "following": false,
                },
              },
            ],
            "count": 1,
            "createdAt": "<instant>",
            "declarationId": "<uuid>",
            "id": "<uuid>",
            "office": {
              "id": "<uuid>",
              "jurisdictionName": "Fixture County",
              "officeTypeId": "attorney-general",
              "slug": "fixture-seat",
              "title": "Fixture Seat",
            },
            "pinned": false,
            "read": false,
            "type": "public_declaration",
          },
          {
            "actorCount": 0,
            "actors": [],
            "closesOn": "2027-06-01",
            "closesTime": "17:00",
            "count": 1,
            "createdAt": "<instant>",
            "days": 14,
            "declarationId": "<uuid>",
            "electionId": "<uuid>",
            "id": "<uuid>",
            "office": {
              "id": "<uuid>",
              "jurisdictionName": "Fixture County",
              "officeTypeId": "attorney-general",
              "slug": "fixture-seat",
              "title": "Fixture Seat",
            },
            "pinned": false,
            "read": false,
            "timezone": "America/Chicago",
            "type": "deadline_reminder",
          },
          {
            "actorCount": 0,
            "actors": [],
            "changedFields": [
              "fee_cents",
              "closes_on",
            ],
            "count": 1,
            "createdAt": "<instant>",
            "declarationId": "<uuid>",
            "electionId": "<uuid>",
            "id": "<uuid>",
            "office": {
              "id": "<uuid>",
              "jurisdictionName": "Fixture County",
              "officeTypeId": "attorney-general",
              "slug": "fixture-seat",
              "title": "Fixture Seat",
            },
            "pinned": true,
            "read": true,
            "type": "deadline_changed",
          },
          {
            "actorCount": 0,
            "actors": [],
            "count": 1,
            "createdAt": "<instant>",
            "id": "<uuid>",
            "notice": "export_ready",
            "pinned": false,
            "read": false,
            "subjectId": "<uuid>",
            "subjectType": "export",
            "type": "account_notice",
          },
        ],
        "nextCursor": null,
        "pinned": [],
      }
    `);
  });

  it('a public declaration names its office and declarer', async () => {
    const viewer = await user();
    const declarer = await user();
    const seat = await office();
    const declaration = await insertDeclaration(db(), {
      userId: declarer.id,
      officeId: seat.id,
      public: true,
    });
    await write(
      viewer.id,
      publicDeclarationRow({
        declarationId: declaration.id,
        officeId: seat.id,
        declarerId: declarer.id,
      }),
      dayAt(1),
    );
    const [item] = ofType((await page(viewer.auth)).items, 'public_declaration');
    expect(item?.actors.map((actor) => actor.id)).toEqual([declarer.id]);
    expect(item?.actors[0]?.viewer).toEqual({ following: false });
    expect(item?.actorCount).toBe(1);
    expect(item?.count).toBe(1);
    expect(item?.declarationId).toBe(declaration.id);
    const [jurisdictionRow] = await db()
      .select({ officeTypeId: offices.officeTypeId })
      .from(offices)
      .where(eq(offices.id, seat.id));
    expect(item?.office).toEqual({
      id: seat.id,
      slug: seat.slug,
      title: seat.title,
      jurisdictionName: expect.stringMatching(/^Fixture County /) as unknown,
      officeTypeId: jurisdictionRow?.officeTypeId,
    });
  });

  it('a reminder carries its stored dates', async () => {
    const viewer = await user();
    const seat = await office({}, 'America/Denver');
    const election = await insertElection(db(), {
      officeId: seat.id,
      electionDate: '2027-11-02',
      filingDeadline: '2027-05-20',
      filingDeadlineTime: '12:00',
    });
    const own = await insertDeclaration(db(), { userId: viewer.id, officeId: seat.id });
    // The declared runner's track closes after the election's headline deadline.
    await write(
      viewer.id,
      deadlineReminderRow({
        electionId: election.id,
        officeId: seat.id,
        declarationId: own.id,
        days: 3,
        threshold: 3,
        closesOn: '2027-05-27',
        closesTime: null,
      }),
      dayAt(1),
    );
    const read = async () => ofType((await page(viewer.auth)).items, 'deadline_reminder');
    const [item] = await read();
    expect(item).toMatchObject({
      electionId: election.id,
      declarationId: own.id,
      days: 3,
      closesOn: '2027-05-27',
      closesTime: null,
      timezone: 'America/Denver',
    });
    await db()
      .update(elections)
      .set({ filingDeadline: '2027-05-30', filingDeadlineTime: '09:00' })
      .where(eq(elections.id, election.id));
    expect(await read()).toEqual([item]);
  });

  it('a changed deadline is pinned until read', async () => {
    const viewer = await user();
    const seat = await office();
    const election = await insertElection(db(), { officeId: seat.id });
    const own = await insertDeclaration(db(), { userId: viewer.id, officeId: seat.id });
    const older = await write(viewer.id, noticeRow(viewer.id), dayAt(2));
    const changed = await write(
      viewer.id,
      changedRow({ officeId: seat.id, declarationId: own.id, electionId: election.id }),
      dayAt(1, 10),
    );
    const newer = await write(viewer.id, noticeRow(viewer.id), dayAt(1, 11));
    const officeLevel = await write(
      viewer.id,
      changedRow({ officeId: seat.id, declarationId: own.id }),
      dayAt(1, 9),
      { read: true },
    );

    const first = await page(viewer.auth);
    expect(first.pinned.map((item) => item.id)).toEqual([changed]);
    expect(first.pinned[0]?.pinned).toBe(true);
    expect(first.pinned[0]?.read).toBe(false);
    expect(first.items.map((item) => item.id)).toEqual([newer, officeLevel, older]);

    const marked = await testApp.request.post('/v1/notifications/read', {
      auth: viewer.auth,
      body: { ids: [changed] },
    });
    expect(marked.status).toBe(200);
    const after = await page(viewer.auth);
    expect(after.pinned).toEqual([]);
    expect(after.items.map((item) => item.id)).toEqual([newer, changed, officeLevel, older]);
    const views = ofType(after.items, 'deadline_changed');
    expect(views.map((view) => [view.id, view.electionId, view.changedFields])).toEqual([
      [changed, election.id, ['fee_cents', 'closes_on']],
      [officeLevel, null, ['fee_cents', 'closes_on']],
    ]);
    expect(views.every((view) => view.pinned && view.read)).toBe(true);

    // An unread changed deadline stays first among six newer unread pinned rows of another type.
    const second = await user();
    const own2 = await insertDeclaration(db(), { userId: second.id, officeId: seat.id });
    const head = await write(
      second.id,
      changedRow({ officeId: seat.id, declarationId: own2.id, electionId: election.id }),
      dayAt(3),
    );
    const others: string[] = [];
    for (let index = 0; index < 6; index += 1) {
      others.push(
        await write(second.id, { ...noticeRow(second.id), pinned: true }, dayAt(1, 8 + index)),
      );
    }
    const pinnedPage = await page(second.auth);
    expect(pinnedPage.pinned.map((item) => item.id)).toEqual([
      head,
      ...[...others].reverse().slice(0, 4),
    ]);
    expect(pinnedPage.items).toEqual([]);
  });

  it('the export notice', async () => {
    const viewer = await user();
    const exportId = newId();
    const id = await write(viewer.id, noticeRow(viewer.id, exportId), dayAt(1));
    const body = await page(viewer.auth);
    expect(body.items).toEqual([
      expect.objectContaining({
        id,
        type: 'account_notice',
        notice: 'export_ready',
        subjectType: 'export',
        subjectId: exportId,
        actors: [],
        actorCount: 0,
        count: 1,
        read: false,
        pinned: false,
      }),
    ]);
  });

  it('a declaration no longer public is left out', async () => {
    const viewer = await user();
    const seat = await office();
    const now = testApp.deps.clock.now();
    const states = [
      { public: false },
      { public: true, endedAt: now },
      { public: true, hiddenAt: now },
    ];
    for (const [index, state] of states.entries()) {
      const declarer = await user();
      const declaration = await insertDeclaration(db(), {
        userId: declarer.id,
        officeId: seat.id,
        ...state,
      });
      await write(
        viewer.id,
        publicDeclarationRow({
          declarationId: declaration.id,
          officeId: seat.id,
          declarerId: declarer.id,
        }),
        dayAt(1, 8 + index),
      );
    }
    // A declaration made private after its notice was written.
    const declarer = await user();
    const later = await insertDeclaration(db(), {
      userId: declarer.id,
      officeId: seat.id,
      public: true,
    });
    await write(
      viewer.id,
      publicDeclarationRow({ declarationId: later.id, officeId: seat.id, declarerId: declarer.id }),
      dayAt(1, 12),
    );
    expect((await page(viewer.auth)).items).toHaveLength(1);
    await db().update(declarations).set({ isPublic: false }).where(eq(declarations.id, later.id));
    expect((await page(viewer.auth)).items).toEqual([]);
  });

  it('a retired office is left out', async () => {
    const viewer = await user();
    const seat = await office();
    const election = await insertElection(db(), { officeId: seat.id });
    await write(
      viewer.id,
      deadlineReminderRow({
        electionId: election.id,
        officeId: seat.id,
        declarationId: null,
        days: 7,
        threshold: 7,
        closesOn: '2027-06-01',
        closesTime: null,
      }),
      dayAt(1),
    );
    expect((await page(viewer.auth)).items).toHaveLength(1);
    await db()
      .update(offices)
      .set({ retiredAt: testApp.deps.clock.now() })
      .where(eq(offices.id, seat.id));
    expect((await page(viewer.auth)).items).toEqual([]);
  });

  it("the viewer's own private declaration names its office here", async () => {
    const viewer = await user();
    const seat = await office();
    const election = await insertElection(db(), { officeId: seat.id });
    const own = await insertDeclaration(db(), {
      userId: viewer.id,
      officeId: seat.id,
      public: false,
      nameInAlerts: false,
    });
    await write(
      viewer.id,
      deadlineReminderRow({
        electionId: election.id,
        officeId: seat.id,
        declarationId: own.id,
        days: 30,
        threshold: 30,
        closesOn: '2027-06-01',
        closesTime: null,
      }),
      dayAt(1),
    );
    const [item] = ofType((await page(viewer.auth)).items, 'deadline_reminder');
    expect(item?.declarationId).toBe(own.id);
    expect(item?.office).toMatchObject({ id: seat.id, title: seat.title, slug: seat.slug });
  });

  it('pages with cursors', async () => {
    const viewer = await user();
    const ids: string[] = [];
    // 45 groups over 12 days.
    for (let index = 0; index < 45; index += 1) {
      ids.push(
        await write(
          viewer.id,
          noticeRow(viewer.id),
          dayAt(1 + Math.floor(index / 4), 8 + (index % 4)),
        ),
      );
    }
    const pages: NotificationsPage[] = [];
    let cursor: string | null = null;
    do {
      const next: NotificationsPage = await page(viewer.auth, {
        limit: '20',
        ...(cursor === null ? {} : { cursor }),
      });
      pages.push(next);
      cursor = next.nextCursor;
    } while (cursor !== null);
    expect(pages.map((each) => each.items.length)).toEqual([20, 20, 5]);
    expect(pages.at(-1)?.nextCursor).toBeNull();
    const listed = pages.flatMap((each) => each.items.map((item) => item.id));
    expect(new Set(listed).size).toBe(45);
    expect(listed).toEqual([...ids].sort().reverse());

    const nextCursor = pages[0]?.nextCursor ?? '';
    const tampered = [
      `${nextCursor.slice(0, -2)}xx`,
      Buffer.from(JSON.stringify({ h: 'not-a-uuid', d: '2027-01-01' })).toString('base64url'),
      Buffer.from(JSON.stringify({ h: ids[0], d: '2027-01-01', x: 1 })).toString('base64url'),
      'not.a.cursor',
    ];
    for (const value of tampered) {
      await expectEnvelope(await list(viewer.auth, { cursor: value }), 'invalid_cursor');
    }
  });

  it('no query per item', async () => {
    const seat = await office();
    const count = async (rows: number): Promise<number> => {
      const viewer = await user();
      for (let index = 0; index < rows; index += 1) {
        const declarer = await user();
        const declaration = await insertDeclaration(db(), {
          userId: declarer.id,
          officeId: seat.id,
          public: true,
        });
        await write(
          viewer.id,
          publicDeclarationRow({
            declarationId: declaration.id,
            officeId: seat.id,
            declarerId: declarer.id,
          }),
          dayAt(1, 0, index),
        );
      }
      testApp.resetStatementCount();
      const body = await page(viewer.auth);
      expect(body.items).toHaveLength(rows);
      return testApp.statementCount();
    };
    expect(await count(20)).toBe(await count(1));
  });

  it('rejects invalid input', async () => {
    const viewer = await user();
    for (const limit of ['0', '51', 'x']) {
      const body = await expectEnvelope(await list(viewer.auth, { limit }), 'invalid_request');
      expect(body.error.fields).toHaveProperty('limit');
    }
    const long = await expectEnvelope(
      await list(viewer.auth, { cursor: 'a'.repeat(513) }),
      'invalid_request',
    );
    expect(long.error.fields).toHaveProperty('cursor');
  });

  it('envelope on every error', async () => {
    await expectEnvelope(await list(null), 'unauthenticated');
    const viewer = await user();
    await expectEnvelope(await list(viewer.auth, { limit: 'x' }), 'invalid_request');
    await expectEnvelope(await list(viewer.auth, { cursor: 'abc' }), 'invalid_cursor');
  });

  it('requires a session', async () => {
    await expectEnvelope(await list(null), 'unauthenticated');
    const other = await insertUser(db());
    const now = testApp.deps.clock.now().getTime();
    const expired = await signIn(db(), other, 'bearer', {
      authenticatedAt: new Date(now - 100 * DAY_MS),
      expiresAt: new Date(now - MINUTE_MS),
    });
    await expectEnvelope(await list(expired), 'unauthenticated');
    await expectEnvelope(
      await list({ kind: 'bearer', token: 'not-a-session-token' }),
      'unauthenticated',
    );
  });

  it('rate-limited', async () => {
    const viewer = await user();
    const now = testApp.deps.clock.now();
    const windowStart = new Date(Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS);
    await insertRateCounter(db(), {
      key: `u:${viewer.id}:notif:1m`,
      windowStart,
      count: NOTIFICATION_CALLS_PER_MINUTE,
    });
    const response = await list(viewer.auth);
    await expectEnvelope(response, 'rate_limited');
    const left = Math.ceil((windowStart.getTime() + MINUTE_MS - now.getTime()) / SECOND_MS);
    expect(response.headers.get('retry-after')).toBe(String(left));
  });

  it("another user's rows never appear", async () => {
    const viewer = await user();
    const other = await user();
    const seat = await office();
    const election = await insertElection(db(), { officeId: seat.id });
    const theirs = await insertDeclaration(db(), { userId: other.id, officeId: seat.id });
    const mine = await write(viewer.id, noticeRow(viewer.id), dayAt(1));
    await write(other.id, noticeRow(other.id), dayAt(1, 11));
    await write(
      other.id,
      changedRow({ officeId: seat.id, declarationId: theirs.id, electionId: election.id }),
      dayAt(1, 12),
    );
    const body = await page(viewer.auth);
    expect(body.items.map((item) => item.id)).toEqual([mine]);
    expect(body.pinned).toEqual([]);
  });
});
