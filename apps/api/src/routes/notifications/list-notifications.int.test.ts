import {
  accountNoticeRow,
  adminAlertRow,
  claimDecisionRow,
  claimPromptRow,
  commentRow,
  comments,
  deadlineChangedRow,
  deadlineReminderRow,
  declarations,
  elections,
  followRow,
  governmentEndsRow,
  helpOfferRow,
  holderChangedRow,
  insertNotificationRows,
  likeRow,
  newFilingRow,
  notifications,
  officeholders,
  offices,
  people,
  posts,
  publicDeclarationRow,
  replyRow,
  reportOutcomeRow,
  repostRow,
  resultCertifiedRow,
  results as resultsTable,
  tagRow,
} from '@citizenrun/db';
import type { NotificationRowInput } from '@citizenrun/db';
import {
  idAt,
  insertBlock,
  insertCandidacy,
  insertComment,
  insertDeclaration,
  insertElection,
  insertFilingTrack,
  insertJurisdiction,
  insertOffice,
  insertOfficeholder,
  insertPerson,
  insertPost,
  insertPostMedia,
  insertRateCounter,
  insertRepost,
  insertResult,
  insertUser,
  withFeedOpen,
} from '@citizenrun/db/testing';
import {
  ERROR_CODES,
  ErrorEnvelopeSchema,
  MeSchema,
  NotificationsPageSchema,
  newId,
} from '@citizenrun/shared';
import type { ErrorCode, NotificationView, NotificationsPage } from '@citizenrun/shared';
import { eq, sql } from 'drizzle-orm';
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
            "room": null,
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

  it('a reminder of a day that sources differ on now names no day, until they agree', async () => {
    // The app of these requests is one that draws the row.
    testApp.deps.chatsClientMin = { ios: '1.4.0', android: '1.4.0', web: '1.4.0' };
    const viewer = await user();
    const seat = await office();
    const election = await insertElection(db(), {
      officeId: seat.id,
      electionDate: '2027-11-02',
      filingDeadline: '2027-05-27',
    });
    await insertFilingTrack(db(), {
      electionId: election.id,
      track: 'nonpartisan',
      opensOn: null,
      closesOn: '2027-05-27',
    });
    const own = await insertDeclaration(db(), { userId: viewer.id, officeId: seat.id });
    const about = { electionId: election.id, officeId: seat.id, declarationId: own.id } as const;
    const day = { days: 3, threshold: 3, closesOn: '2027-05-27', closesTime: null } as const;
    await write(viewer.id, deadlineReminderRow({ ...about, ...day }), dayAt(1, 9));
    await write(
      viewer.id,
      deadlineReminderRow({ ...about, ...day, closesOn: '2027-05-25', unsettled: true }),
      dayAt(1, 10),
    );
    const dispute = (value: string | null) =>
      db().execute(
        value === null
          ? sql`update elections set deadline_conflict = null where id = ${election.id}::uuid`
          : sql`update elections set deadline_conflict = jsonb_build_array(jsonb_build_object(
                  'track', 'nonpartisan', 'field', 'closes_on',
                  'computed', jsonb_build_object('value', '2027-05-27'),
                  'scraped', jsonb_build_object('value', ${value}::text)))
                where id = ${election.id}::uuid`,
      );
    await dispute('2027-05-25');
    const items = (await page(viewer.auth)).items;
    expect(ofType(items, 'deadline_reminder')).toEqual([]);
    const unsettled = ofType(items, 'deadline_unsettled');
    // One row for the election, the newest.
    expect(unsettled).toHaveLength(1);
    expect(unsettled[0]).toMatchObject({ electionId: election.id, declarationId: own.id });
    expect(JSON.stringify(unsettled)).not.toContain('2027-05-2');
    // Settled: both rows name the day that stands.
    await dispute(null);
    const settled = ofType((await page(viewer.auth)).items, 'deadline_reminder');
    expect(settled.map((item) => item.closesOn)).toEqual(['2027-05-27', '2027-05-27']);
  });

  it('a reminder shows the closing hour of its day as it is now', async () => {
    const viewer = await user();
    const seat = await office();
    const election = await insertElection(db(), {
      officeId: seat.id,
      electionDate: '2027-11-02',
      filingDeadline: '2027-05-27',
      filingDeadlineTime: '12:00',
    });
    const setHour = (table: 'elections' | 'filing_tracks', hour: string | null) =>
      db().execute(
        table === 'elections'
          ? sql`update elections set filing_deadline_time = ${hour}::time where id = ${election.id}::uuid`
          : sql`update filing_tracks set closes_time = ${hour}::time
                where election_id = ${election.id}::uuid and track = 'independent'`,
      );
    await insertFilingTrack(db(), {
      electionId: election.id,
      track: 'independent',
      opensOn: null,
      closesOn: '2027-05-27',
      closesTime: '12:00',
    });
    const own = await insertDeclaration(db(), {
      userId: viewer.id,
      officeId: seat.id,
      ballotLine: 'independent',
    });
    const stored = {
      electionId: election.id,
      officeId: seat.id,
      days: 3,
      closesOn: '2027-05-27',
      closesTime: '12:00',
    } as const;
    // The row of the run and the row of a follow, told apart by the run they name.
    await write(
      viewer.id,
      deadlineReminderRow({ ...stored, declarationId: own.id, threshold: 3 }),
      dayAt(1, 10),
    );
    await write(
      viewer.id,
      deadlineReminderRow({ ...stored, declarationId: null, threshold: 7 }),
      dayAt(1, 9),
    );
    const hours = async () =>
      ofType((await page(viewer.auth)).items, 'deadline_reminder').map((item) => [
        item.declarationId === null ? 'follow' : 'run',
        item.closesOn,
        item.closesTime,
      ]);
    await setHour('filing_tracks', '17:00');
    await setHour('elections', '16:00');
    expect(await hours()).toEqual([
      ['run', '2027-05-27', '17:00'],
      ['follow', '2027-05-27', '16:00'],
    ]);
    // No source states the hour any more: none is made up.
    await setHour('filing_tracks', null);
    expect((await hours())[0]).toEqual(['run', '2027-05-27', null]);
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

  it('the end of a government carries its day and source, also once its office is retired', async () => {
    const viewer = await user();
    const seat = await office({ title: 'Fixture Clerk' });
    const own = await insertDeclaration(db(), { userId: viewer.id, officeId: seat.id });
    const endOn = (day: string | null, sourceUrl: string | null) =>
      db().execute(
        sql`update jurisdictions set ended_on = ${day}::date,
                   field_meta = ${JSON.stringify(sourceUrl === null ? {} : { ended_on: { source_url: sourceUrl } })}::jsonb
            where id = ${seat.jurisdictionId}::uuid`,
      );
    const ends = await write(
      viewer.id,
      governmentEndsRow({ declarationId: own.id, officeId: seat.id, bundleId: newId() }),
      dayAt(3),
    );
    // Newer pinned rows of another type do not hide it.
    for (let index = 0; index < 5; index += 1) {
      await write(viewer.id, { ...noticeRow(viewer.id), pinned: true }, dayAt(1, 8 + index));
    }
    await endOn('2027-12-31', 'https://laws.example.test/order');
    await db()
      .update(offices)
      .set({ retiredAt: testApp.deps.clock.now() })
      .where(eq(offices.id, seat.id));
    const first = await page(viewer.auth);
    expect(first.pinned[0]).toEqual({
      id: ends,
      createdAt: expect.any(String) as unknown,
      type: 'government_ends',
      read: false,
      pinned: true,
      count: 1,
      actors: [],
      actorCount: 0,
      office: {
        id: seat.id,
        slug: seat.slug,
        title: 'Fixture Clerk',
        jurisdictionName: expect.any(String) as unknown,
        officeTypeId: seat.officeTypeId,
      },
      declarationId: own.id,
      endsOn: '2027-12-31',
      timezone: 'America/Chicago',
      sourceUrl: 'https://laws.example.test/order',
    });
    // A day no source states any more is not shown.
    for (const [day, sourceUrl] of [
      ['2027-12-31', null],
      [null, null],
    ] as const) {
      await endOn(day, sourceUrl);
      const later = await page(viewer.auth);
      expect(ofType([...later.pinned, ...later.items], 'government_ends')).toEqual([]);
    }
  });

  it('results and a new holder carry their day and source, and go with what they rest on', async () => {
    const viewer = await user();
    const seat = await office({ title: 'Fixture Clerk' });
    const result = await insertResult(db(), {
      officeId: seat.id,
      electionDate: '2027-01-12',
      certified: true,
      totalVotes: 1234,
      sourceUrl: 'https://results.example.test/2027',
    });
    const before = await insertPerson(db(), { name: 'Fixture Before' });
    const after = await insertPerson(db(), { name: 'Fixture After' });
    const proof = { source_url: 'https://council.example.test/members' };
    const since = utcDate(dayAt(6));
    const held = await insertOfficeholder(db(), {
      officeId: seat.id,
      personId: after.id,
      since,
      fieldMeta: { since: proof },
    });
    await write(
      viewer.id,
      resultCertifiedRow({ officeId: seat.id, electionDate: '2027-01-12', bundleId: newId() }),
      dayAt(2),
    );
    await write(
      viewer.id,
      holderChangedRow({
        officeId: seat.id,
        personId: before.id,
        since,
        moreCount: 2,
        bundleId: newId(),
      }),
      dayAt(1),
    );
    const shown = async () => (await page(viewer.auth)).items;
    const unread = async () => {
      const me = await testApp.request.get('/v1/me', { auth: viewer.auth });
      return MeSchema.parse(await me.json()).unreadNotifications;
    };
    // Nobody of that name holds the office: the row of the person before is not listed.
    const [results, ...none] = await shown();
    expect(none).toEqual([]);
    expect(results).toMatchObject({
      type: 'result_certified',
      office: { id: seat.id, title: 'Fixture Clerk' },
      electionDate: '2027-01-12',
      officeCount: 1,
      sourceUrl: 'https://results.example.test/2027',
    });
    expect(JSON.stringify(results)).not.toContain('1234');
    expect(await unread()).toBe(1);
    // Merged into the one who holds it: listed under that person, with the day as it stands now.
    await db().update(people).set({ mergedInto: after.id }).where(eq(people.id, before.id));
    expect((await shown())[0]).toMatchObject({
      type: 'holder_changed',
      person: { id: after.id },
      since,
      moreCount: 2,
      officeCount: 1,
      sourceUrl: proof.source_url,
    });
    expect(await unread()).toBe(2);
    // A first day corrected to years ago: there was no new holder.
    await db()
      .update(officeholders)
      .set({ since: '2020-01-01' })
      .where(eq(officeholders.id, held.id));
    expect((await shown()).map((view) => view.type)).toEqual(['result_certified']);
    // Two seats of the day: the notice stands, once, while either result does.
    const second = await insertResult(db(), {
      officeId: seat.id,
      electionDate: '2027-01-12',
      seat: 'ward-2',
      certified: true,
    });
    expect((await shown()).map((view) => view.type)).toEqual(['result_certified']);
    await db().update(resultsTable).set({ certified: false }).where(eq(resultsTable.id, second.id));
    expect((await shown()).map((view) => view.type)).toEqual(['result_certified']);
    // The result taken back.
    await db().update(resultsTable).set({ certified: false }).where(eq(resultsTable.id, result.id));
    expect(await shown()).toEqual([]);
    expect(await unread()).toBe(0);
  });

  it('a row for many offices counts and names those whose news still stands', async () => {
    const viewer = await user();
    const day = '2027-01-12';
    const since = utcDate(dayAt(6));
    const seats = [await office({ title: 'Clerk A' }), await office({ title: 'Clerk B' })];
    seats.push(await office({ title: 'Clerk C' }));
    const found: { office: string; result: string; person: string }[] = [];
    for (const [n, seat] of seats.entries()) {
      const result = await insertResult(db(), {
        officeId: seat.id,
        electionDate: day,
        certified: true,
        sourceUrl: `https://results.example.test/${String(n)}`,
      });
      const person = await insertPerson(db(), { name: `Fixture Holder ${'ABC'.charAt(n)}` });
      await insertOfficeholder(db(), {
        officeId: seat.id,
        personId: person.id,
        since,
        fieldMeta: { since: { source_url: `https://council.example.test/${String(n)}` } },
      });
      found.push({ office: seat.id, result: result.id, person: person.id });
    }
    const [a, b, c] = found;
    if (a === undefined || b === undefined || c === undefined) throw new Error('No scene.');
    await write(
      viewer.id,
      resultCertifiedRow({
        officeId: a.office,
        electionDate: day,
        bundleId: newId(),
        summary: { office_count: 3, keys: found.map((one) => `${one.office}:${day}`) },
      }),
      dayAt(2),
    );
    await write(
      viewer.id,
      holderChangedRow({
        officeId: a.office,
        personId: a.person,
        since,
        moreCount: 2,
        bundleId: newId(),
        summary: {
          office_count: 3,
          keys: found.map((one) => `${one.office}:${one.person}:${since}`),
        },
      }),
      dayAt(1),
    );
    const shown = async () => (await page(viewer.auth)).items;
    const unread = async () => {
      const me = await testApp.request.get('/v1/me', { auth: viewer.auth });
      return MeSchema.parse(await me.json()).unreadNotifications;
    };
    expect(await shown()).toMatchObject([
      { type: 'holder_changed', office: { title: 'Clerk A' }, officeCount: 3, moreCount: 2 },
      { type: 'result_certified', office: { title: 'Clerk A' }, officeCount: 3 },
    ]);

    // The newest result is taken back, and the person named first is taken down.
    await db().update(resultsTable).set({ certified: false }).where(eq(resultsTable.id, a.result));
    await db().update(people).set({ rosterOnly: true }).where(eq(people.id, a.person));
    expect(await shown()).toMatchObject([
      { office: { title: 'Clerk B' }, person: { id: b.person }, officeCount: 2, moreCount: 0 },
      { office: { title: 'Clerk B' }, officeCount: 2 },
    ]);
    expect(await unread()).toBe(2);

    // One office is left: the row is told as its own.
    await db()
      .update(offices)
      .set({ retiredAt: dayAt(1) })
      .where(eq(offices.id, b.office));
    expect(await shown()).toMatchObject([
      {
        office: { title: 'Clerk C' },
        person: { id: c.person },
        since,
        officeCount: 1,
        moreCount: 0,
        sourceUrl: 'https://council.example.test/2',
      },
      {
        office: { title: 'Clerk C' },
        electionDate: day,
        officeCount: 1,
        sourceUrl: 'https://results.example.test/2',
      },
    ]);

    // None is left.
    await db()
      .update(offices)
      .set({ retiredAt: dayAt(1) })
      .where(eq(offices.id, c.office));
    expect(await shown()).toEqual([]);
    expect(await unread()).toBe(0);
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

describe('GET /v1/notifications, social rows', () => {
  withFeedOpen();

  function likeOf(postId: string, actorId: string, at: Date): NotificationRowInput {
    return likeRow({ postId, actorId, utcDate: utcDate(at) });
  }

  async function likes(viewerId: string, postId: string, actors: string[], daysAgo = 1) {
    const ids: string[] = [];
    for (const [index, actorId] of actors.entries()) {
      const at = dayAt(daysAgo, 9 + index);
      ids.push(await write(viewerId, likeOf(postId, actorId, at), at));
    }
    return ids;
  }

  it('three likes from three users on one post in one day form one group with count 3 and actors newest first', async () => {
    const viewer = await user();
    const post = await insertPost(db(), { authorId: viewer.id });
    const a = await user({ handle: 'fixture_a' });
    const b = await user({ handle: 'fixture_b' });
    const c = await user({ handle: 'fixture_c' });
    const ids = await likes(viewer.id, post.id, [c.id, b.id, a.id]);
    const body = await page(viewer.auth);
    expect(body.items).toHaveLength(1);
    const [item] = ofType(body.items, 'like');
    expect(item?.id).toBe(ids[2]);
    expect(item?.count).toBe(3);
    expect(item?.actorCount).toBe(3);
    expect(item?.actors.map((actor) => actor.handle)).toEqual([
      'fixture_a',
      'fixture_b',
      'fixture_c',
    ]);
    // The grouped key's count: the other actors besides the first.
    expect((item?.actorCount ?? 0) - 1).toBe(2);
    expect(item?.post).toEqual({ id: post.id, kind: 'post', thumb: null });
  });

  it('the same likes split over two UTC days form two groups', async () => {
    const viewer = await user();
    const post = await insertPost(db(), { authorId: viewer.id });
    const [a, b] = [await user(), await user()];
    await likes(viewer.id, post.id, [a.id], 2);
    await likes(viewer.id, post.id, [b.id], 1);
    const body = await page(viewer.auth);
    expect(body.items.map((item) => [item.type, item.count, item.actorCount])).toEqual([
      ['like', 1, 1],
      ['like', 1, 1],
    ]);
  });

  it('a like from a user the viewer then blocked is left out of actors, count and actorCount, and a group with no visible actor is absent', async () => {
    const viewer = await user();
    const post = await insertPost(db(), { authorId: viewer.id });
    const other = await insertPost(db(), { authorId: viewer.id });
    const [kept, blocked] = [await user({ handle: 'fixture_kept' }), await user()];
    await likes(viewer.id, post.id, [kept.id, blocked.id]);
    await likes(viewer.id, other.id, [blocked.id], 2);
    await insertBlock(db(), { blockerId: viewer.id, blockedId: blocked.id });
    const body = await page(viewer.auth);
    expect(body.items).toHaveLength(1);
    expect(body.items[0]).toMatchObject({ count: 1, actorCount: 1 });
    expect(body.items[0]?.actors.map((actor) => actor.handle)).toEqual(['fixture_kept']);
  });

  it('a like on a post the viewer deleted is absent', async () => {
    const viewer = await user();
    const post = await insertPost(db(), { authorId: viewer.id });
    const kept = await insertPost(db(), { authorId: viewer.id });
    const actor = await user();
    await likes(viewer.id, post.id, [actor.id], 2);
    const [keptId] = await likes(viewer.id, kept.id, [actor.id], 1);
    // E-POST-03 deletes the row.
    await db().delete(posts).where(eq(posts.id, post.id));
    const body = await page(viewer.auth);
    expect(body.items.map((item) => item.id)).toEqual([keptId]);
  });

  it('marking read clears the unread count in GET /v1/me', async () => {
    const viewer = await user();
    const post = await insertPost(db(), { authorId: viewer.id });
    const [a, b] = [await user(), await user()];
    const ids = await likes(viewer.id, post.id, [a.id, b.id]);
    const unread = async (): Promise<number> => {
      const response = await testApp.request.get('/v1/me', { auth: viewer.auth });
      expect(response.status).toBe(200);
      return MeSchema.parse(await response.json()).unreadNotifications;
    };
    expect(await unread()).toBe(2);
    const marked = await testApp.request.post('/v1/notifications/read', {
      auth: viewer.auth,
      body: { upTo: ids[1] },
    });
    expect(marked.status).toBe(200);
    expect(await unread()).toBe(0);
    expect((await page(viewer.auth)).items[0]?.read).toBe(true);
  });

  it('paging over 45 groups with limit 20 returns 20, 20 and 5 with no group twice', async () => {
    const viewer = await user();
    const actor = await user();
    for (let index = 0; index < 45; index += 1) {
      const post = await insertPost(db(), { authorId: viewer.id });
      const at = dayAt(1 + Math.floor(index / 4), 8 + (index % 4));
      await write(viewer.id, likeOf(post.id, actor.id, at), at);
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
    const listed = pages.flatMap((each) => each.items.map((item) => item.id));
    expect(new Set(listed).size).toBe(45);
  });

  it('each social variant carries its keys', async () => {
    const viewer = await user();
    const actor = await user({ handle: 'fixture_actor' });
    const post = await insertPost(db(), { authorId: viewer.id });
    // The first finished row gives the thumbnail: an unfinished row comes before it.
    await insertPostMedia(db(), { postId: post.id, position: 0, unfinished: true });
    const finished = await insertPostMedia(db(), { postId: post.id, position: 1 });
    const tagging = await insertPost(db(), { authorId: actor.id });
    const media = await insertPostMedia(db(), { postId: tagging.id });
    // 139 letters and an emoji: the 140th code point is the emoji, kept whole.
    const long = `${'a'.repeat(139)}\u{1F600}${'b'.repeat(20)}`;
    const comment = await insertComment(db(), { postId: post.id, authorId: actor.id, body: long });
    const own = await insertComment(db(), { postId: tagging.id, authorId: viewer.id });
    const reply = await insertComment(db(), {
      postId: tagging.id,
      authorId: actor.id,
      parentId: own.id,
    });
    const reportId = newId();
    const removed = await insertPost(db(), { authorId: viewer.id, status: 'removed' });
    const at = (hour: number) => dayAt(1, hour);
    const day = utcDate(at(1));
    await write(viewer.id, likeRow({ postId: post.id, actorId: actor.id, utcDate: day }), at(1));
    await write(viewer.id, tagRow({ postId: tagging.id, authorId: actor.id }), at(2));
    await write(
      viewer.id,
      commentRow({ commentId: comment.id, postId: post.id, actorId: actor.id, utcDate: day }),
      at(3),
    );
    await write(
      viewer.id,
      replyRow({
        replyId: reply.id,
        postId: tagging.id,
        parentId: own.id,
        actorId: actor.id,
        utcDate: day,
      }),
      at(4),
    );
    await write(
      viewer.id,
      followRow({ recipientId: viewer.id, actorId: actor.id, utcDate: day }),
      at(5),
    );
    await write(viewer.id, reportOutcomeRow({ reportId, outcome: 'dismissed' }), at(6));
    await write(
      viewer.id,
      accountNoticeRow({
        recipientId: viewer.id,
        kind: 'content_removed',
        subjectType: 'post',
        subjectId: removed.id,
        utcDate: day,
      }),
      at(7),
    );
    // An admin alert of the viewer is never listed.
    await write(
      viewer.id,
      adminAlertRow({
        kind: 'threat_report',
        subjectType: 'report',
        subjectId: reportId,
        utcDate: day,
        window: null,
      }),
      at(8),
    );

    const body = await page(viewer.auth);
    expect(body.items.map((item) => item.type)).toEqual([
      'account_notice',
      'report_outcome',
      'follow',
      'reply',
      'comment',
      'tag',
      'like',
    ]);
    const thumbOf = (row: { thumbKey: string | null }) => ({
      key: row.thumbKey,
      url: expect.stringContaining(row.thumbKey ?? 'none') as unknown,
      width: 320,
      height: 400,
    });
    const [liked] = ofType(body.items, 'like');
    expect(liked?.post).toEqual({ id: post.id, kind: 'post', thumb: thumbOf(finished) });
    expect(liked?.actors.map((each) => each.handle)).toEqual(['fixture_actor']);
    const [tagged] = ofType(body.items, 'tag');
    expect(tagged?.post).toEqual({ id: tagging.id, kind: 'post', thumb: thumbOf(media) });
    const [commented] = ofType(body.items, 'comment');
    expect(commented?.post.id).toBe(post.id);
    expect(commented?.comment.id).toBe(comment.id);
    expect(commented?.comment.postId).toBe(post.id);
    expect(Array.from(commented?.comment.excerpt ?? '')).toHaveLength(140);
    expect(commented?.comment.excerpt.endsWith('\u{1F600}')).toBe(true);
    const [replied] = ofType(body.items, 'reply');
    expect(replied).toMatchObject({
      post: { id: tagging.id },
      comment: { id: reply.id, postId: tagging.id },
      parentCommentId: own.id,
    });
    const [followed] = ofType(body.items, 'follow');
    expect(Object.keys(followed ?? {}).sort()).toEqual([
      'actorCount',
      'actors',
      'count',
      'createdAt',
      'id',
      'pinned',
      'read',
      'type',
    ]);
    const [outcome] = ofType(body.items, 'report_outcome');
    expect(outcome).toMatchObject({ reportId, outcome: 'dismissed', actorCount: 0 });
    const [notice] = ofType(body.items, 'account_notice');
    expect(notice).toMatchObject({
      notice: 'content_removed',
      subjectType: 'post',
      subjectId: removed.id,
    });
    expect(JSON.stringify(body)).not.toContain('admin_alert');
    expect(JSON.stringify(body)).not.toContain('threat_report');
  });

  it('a repost or a share carries no thumbnail', async () => {
    const viewer = await user();
    const actor = await user();
    const original = await insertPost(db(), { authorId: actor.id });
    await insertPostMedia(db(), { postId: original.id });
    const repost = await insertRepost(db(), { original: original.id, authorId: viewer.id });
    await write(
      viewer.id,
      likeRow({ postId: repost.id, actorId: actor.id, utcDate: utcDate(dayAt(1)) }),
      dayAt(1),
    );
    const [item] = ofType((await page(viewer.auth)).items, 'like');
    expect(item?.post).toEqual({ id: repost.id, kind: 'repost', thumb: null });
  });

  it('a comment target the viewer can no longer see drops its group', async () => {
    const viewer = await user();
    const post = await insertPost(db(), { authorId: viewer.id });
    const actor = await user();
    const hidden = await insertComment(db(), { postId: post.id, authorId: actor.id });
    const shown = await insertComment(db(), { postId: post.id, authorId: actor.id });
    await write(
      viewer.id,
      commentRow({
        commentId: hidden.id,
        postId: post.id,
        actorId: actor.id,
        utcDate: utcDate(dayAt(2)),
      }),
      dayAt(2),
    );
    const kept = await write(
      viewer.id,
      commentRow({
        commentId: shown.id,
        postId: post.id,
        actorId: actor.id,
        utcDate: utcDate(dayAt(1)),
      }),
      dayAt(1),
    );
    // Another user's comment held by moderation is not the viewer's to see.
    await db().update(comments).set({ status: 'held' }).where(eq(comments.id, hidden.id));
    const body = await page(viewer.auth);
    expect(body.items.map((item) => item.id)).toEqual([kept]);
  });

  it("another user's social rows never appear", async () => {
    const viewer = await user();
    const other = await user();
    const actor = await user();
    const post = await insertPost(db(), { authorId: other.id });
    const at = dayAt(1);
    await write(
      other.id,
      likeRow({ postId: post.id, actorId: actor.id, utcDate: utcDate(at) }),
      at,
    );
    await write(
      other.id,
      followRow({ recipientId: other.id, actorId: actor.id, utcDate: utcDate(at) }),
      at,
    );
    const body = await page(viewer.auth);
    expect(body.items).toEqual([]);
    expect(body.pinned).toEqual([]);
  });
});

describe('GET /v1/notifications, repost rows', () => {
  withFeedOpen();

  /** One repost row for each actor on `original`, an hour apart on the day `daysAgo`, as J-notify.event writes them. */
  async function reposts(viewerId: string, originalId: string, actors: string[], daysAgo = 1) {
    const ids: string[] = [];
    for (const [index, actorId] of actors.entries()) {
      const repost = await insertRepost(db(), { original: originalId, authorId: actorId });
      const at = dayAt(daysAgo, 9 + index);
      const row = repostRow({ originalId, repostId: repost.id, actorId, utcDate: utcDate(at) });
      ids.push(await write(viewerId, row, at));
    }
    return ids;
  }

  it('repost rows group per original and day with the original as post', async () => {
    const viewer = await user();
    const original = await insertPost(db(), { authorId: viewer.id });
    await insertPostMedia(db(), { postId: original.id });
    const other = await insertPost(db(), { authorId: viewer.id });
    const [a, b, c] = [
      await user({ handle: 'fixture_a' }),
      await user({ handle: 'fixture_b' }),
      await user({ handle: 'fixture_c' }),
    ];
    const ids = await reposts(viewer.id, original.id, [c.id, b.id, a.id]);
    // Another day, and another original, are groups of their own.
    const d = await user();
    await reposts(viewer.id, original.id, [d.id], 3);
    await reposts(viewer.id, other.id, [a.id], 2);
    const body = await page(viewer.auth);
    const groups = ofType(body.items, 'repost');
    expect(groups.map((item) => [item.post.id, item.count, item.actorCount])).toEqual([
      [original.id, 3, 3],
      [other.id, 1, 1],
      [original.id, 1, 1],
    ]);
    const [newest] = groups;
    expect(newest?.id).toBe(ids[2]);
    expect(newest?.actors.map((actor) => actor.handle)).toEqual([
      'fixture_a',
      'fixture_b',
      'fixture_c',
    ]);
    // The original's ref with its first finished photo, never the repost's.
    expect(newest?.post.kind).toBe('post');
    expect(newest?.post.thumb).not.toBeNull();
    expect(groups[1]?.post).toEqual({ id: other.id, kind: 'post', thumb: null });
  });

  it('a reposter the viewer then blocked is left out', async () => {
    const viewer = await user();
    const original = await insertPost(db(), { authorId: viewer.id });
    const lonely = await insertPost(db(), { authorId: viewer.id });
    const [kept, blocked] = [await user({ handle: 'fixture_kept' }), await user()];
    await reposts(viewer.id, original.id, [kept.id, blocked.id]);
    await reposts(viewer.id, lonely.id, [blocked.id], 2);
    await insertBlock(db(), { blockerId: viewer.id, blockedId: blocked.id });
    const groups = ofType((await page(viewer.auth)).items, 'repost');
    expect(groups).toHaveLength(1);
    expect(groups[0]).toMatchObject({ count: 1, actorCount: 1, post: { id: original.id } });
    expect(groups[0]?.actors.map((actor) => actor.handle)).toEqual(['fixture_kept']);
  });
});

// E-NOTIF-01's candidate rows: filings, prompts, claim decisions, help offers and the links notices.
describe('GET /v1/notifications, candidate rows', () => {
  let elected = 0;

  /** A filing is listed while its candidacy is on file. Each is in an election of its own. */
  async function filed(officeId: string, personId: string): Promise<string> {
    elected += 1;
    const electionDate = new Date(Date.UTC(2027, 3, elected)).toISOString().slice(0, 10);
    const election = await insertElection(db(), { officeId, electionDate });
    const status = 'filed';
    return (await insertCandidacy(db(), { personId, electionId: election.id, status })).id;
  }

  it('new_filing and claim_prompt rows carry the office, the person and the candidacy id', async () => {
    const viewer = await user();
    const seat = await office({ title: 'Fixture Treasurer' });
    const person = await insertPerson(db());
    const candidacyId = await filed(seat.id, person.id);
    const prompted = newId();
    await write(
      viewer.id,
      newFilingRow({ candidacyId, officeId: seat.id, personId: person.id }),
      dayAt(1, 9),
    );
    await write(
      viewer.id,
      claimPromptRow({ candidacyId: prompted, officeId: seat.id, personId: person.id }),
      dayAt(1, 10),
    );
    const body = await page(viewer.auth);
    const [filing] = ofType(body.items, 'new_filing');
    expect(filing).toMatchObject({
      pinned: false,
      office: { id: seat.id, slug: seat.slug, title: 'Fixture Treasurer' },
      person: { id: person.id, slug: person.slug, name: person.name },
      candidacyId,
      actors: [],
      actorCount: 0,
    });
    // An unread prompt is pinned, so it is listed apart.
    expect(ofType(body.items, 'claim_prompt')).toEqual([]);
    const [prompt] = ofType(body.pinned, 'claim_prompt');
    expect(prompt).toMatchObject({
      pinned: true,
      office: { id: seat.id, slug: seat.slug },
      person: { id: person.id, slug: person.slug },
      candidacyId: prompted,
    });
  });

  it('claim_decision carries the person, the claim id and the decision', async () => {
    const viewer = await user();
    const person = await insertPerson(db());
    const claimId = newId();
    await write(
      viewer.id,
      claimDecisionRow({ claimId, personId: person.id, decision: 'revoked' }),
      dayAt(1),
    );
    const [decision] = ofType((await page(viewer.auth)).items, 'claim_decision');
    expect(decision).toMatchObject({
      person: { id: person.id, slug: person.slug },
      claimId,
      decision: 'revoked',
      actors: [],
      actorCount: 0,
    });
  });

  it('a help_offer group lists up to three offerers newest first', async () => {
    const viewer = await user();
    const offerers: string[] = [];
    for (let index = 0; index < 4; index += 1) {
      const offerer = await user();
      offerers.push(offerer.id);
      const at = dayAt(1, 9, index);
      await write(viewer.id, helpOfferRow({ offererId: offerer.id, utcDate: utcDate(at) }), at);
    }
    const body = await page(viewer.auth);
    expect(body.items).toHaveLength(1);
    const [group] = ofType(body.items, 'help_offer');
    expect(group?.count).toBe(4);
    expect(group?.actorCount).toBe(4);
    expect(group?.actors.map((actor) => actor.id)).toEqual(offerers.slice(1).reverse());
  });

  it('a links notice has subjectType person', async () => {
    const viewer = await user();
    const person = await insertPerson(db(), { claimedBy: viewer.id });
    await write(
      viewer.id,
      accountNoticeRow({
        recipientId: viewer.id,
        kind: 'links_approved',
        subjectType: 'person',
        subjectId: person.id,
        utcDate: utcDate(testApp.deps.clock.now()),
      }),
      dayAt(1),
    );
    const [notice] = ofType((await page(viewer.auth)).items, 'account_notice');
    expect(notice).toMatchObject({
      notice: 'links_approved',
      subjectType: 'person',
      subjectId: person.id,
    });
  });

  it('a group naming a retired person is dropped and leaves no gap in the page', async () => {
    const viewer = await user();
    const seat = await office();
    const kept = await insertPerson(db());
    const retired = await insertPerson(db());
    const candidacies = [await filed(seat.id, kept.id), await filed(seat.id, kept.id)] as const;
    const oldest = await write(
      viewer.id,
      newFilingRow({ candidacyId: candidacies[0], officeId: seat.id, personId: kept.id }),
      dayAt(1, 8),
    );
    await write(
      viewer.id,
      claimDecisionRow({ claimId: newId(), personId: retired.id, decision: 'approved' }),
      dayAt(1, 9),
    );
    const newest = await write(
      viewer.id,
      newFilingRow({ candidacyId: candidacies[1], officeId: seat.id, personId: kept.id }),
      dayAt(1, 10),
    );
    await db()
      .update(people)
      .set({ retiredAt: testApp.deps.clock.now() })
      .where(eq(people.id, retired.id));
    const both = await page(viewer.auth, { limit: '2' });
    expect(both.items.map((item) => item.id)).toEqual([newest, oldest]);
    expect(both.nextCursor).toBeNull();
    const first = await page(viewer.auth, { limit: '1' });
    expect(first.items.map((item) => item.id)).toEqual([newest]);
    const second = await page(viewer.auth, { limit: '1', cursor: first.nextCursor ?? '' });
    expect(second.items.map((item) => item.id)).toEqual([oldest]);
    expect(second.nextCursor).toBeNull();
  });

  it('no query per item', async () => {
    const seat = await office();
    const count = async (rows: number): Promise<number> => {
      const viewer = await user();
      for (let index = 0; index < rows; index += 1) {
        const person = await insertPerson(db());
        const candidacyId = await filed(seat.id, person.id);
        await write(
          viewer.id,
          newFilingRow({ candidacyId, officeId: seat.id, personId: person.id }),
          dayAt(1, 8, index),
        );
        await write(
          viewer.id,
          claimDecisionRow({ claimId: newId(), personId: person.id, decision: 'approved' }),
          dayAt(1, 9, index),
        );
        const offerer = await user();
        const at = dayAt(1, 10, index);
        await write(viewer.id, helpOfferRow({ offererId: offerer.id, utcDate: utcDate(at) }), at);
        await write(
          viewer.id,
          accountNoticeRow({
            recipientId: viewer.id,
            kind: 'links_rejected',
            subjectType: 'person',
            subjectId: person.id,
            utcDate: utcDate(dayAt(1 + index)),
          }),
          dayAt(1, 11, index),
        );
      }
      const prompted = await insertPerson(db());
      await write(
        viewer.id,
        claimPromptRow({ candidacyId: newId(), officeId: seat.id, personId: prompted.id }),
        dayAt(1, 12),
      );
      testApp.resetStatementCount();
      const body = await page(viewer.auth, { limit: '50' });
      // The help offers of a day are one group.
      expect(body.items).toHaveLength(rows * 3 + 1);
      expect(body.pinned).toHaveLength(1);
      return testApp.statementCount();
    };
    expect(await count(6)).toBe(await count(1));
  });
});
