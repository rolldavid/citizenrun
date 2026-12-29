import { sessions } from '@citizenrun/db';
import type { Db } from '@citizenrun/db';
import {
  getTestDb,
  idAt,
  insertFeedSnapshot,
  insertRateCounter,
  insertUser,
  insertUserAffinity,
  withFeedOpen,
} from '@citizenrun/db/testing';
import {
  ERROR_CODES,
  ErrorEnvelopeSchema,
  FEED_BATCH_EVENTS,
  FEED_DWELL_MAX_MS,
  LIMITS,
  RecordFeedEventsResponseSchema,
  newId,
  officeItemKey,
} from '@citizenrun/shared';
import type { ErrorCode, FeedSnapshotItem } from '@citizenrun/shared';
import { eq, sql } from 'drizzle-orm';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { flagsOf } from '../../deps.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { signIn } from '../../testing/auth.ts';
import {
  paidSnapshotItem,
  postSnapshotItem,
  runAgainstSnapshotItem,
  spotlightSnapshotItem,
} from '../../testing/feed-items.ts';
import type { TestAuth, TestRequestOptions, TestResponse } from '../../testing/request.ts';

// What the app does with the feed open; feed-closed.int.test.ts holds what it does without.
withFeedOpen();

// E-FEED-02 (TEST-feed-events, TEST-api-FEED, CTL-55): events are matched to the viewer's stored
// items by snapshot and position; what does not match is dropped and counted. Snapshots
// are inserted with the factory; created_at is stamped by Postgres, and a snapshot older than 24
// hours is inserted 25 hours back.

const PATH = '/v1/feed/events';
const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
// feed.events: 6 batches a minute per user.
const BATCHES_PER_MINUTE = 6;
const SCHOOL_BOARD = { issueId: 'schools', officeTypeId: 'school-board' } as const;

let testApp: TestApp;
let db: Db;

beforeAll(async () => {
  // The template's partitions are from the day it was built.
  const harness = getTestDb();
  await harness.execute(sql`select os_ensure_month_partitions('feed_events', 2)`);
  await harness.execute(sql`select os_ensure_month_partitions('feed_features', 2)`);
});

beforeEach(async () => {
  testApp = await createTestApp();
  db = testApp.deps.db;
  // Five seconds into a minute, so no case crosses a rate-limit window.
  const now = testApp.deps.clock.now();
  testApp.deps.clock.set(
    new Date(Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS + 5 * SECOND_MS),
  );
});

type Member = { id: string; auth: TestAuth };

async function member(overrides: Parameters<typeof insertUser>[1] = {}): Promise<Member> {
  const row = await insertUser(db, overrides);
  return { id: row.id, auth: await signIn(db, row, 'bearer') };
}

async function snapshot(
  userId: string,
  items: readonly FeedSnapshotItem[],
  overrides: Parameters<typeof insertFeedSnapshot>[1] = {},
): Promise<string> {
  return (await insertFeedSnapshot(db, { userId, items, ...overrides })).id;
}

type EventInput = {
  snapshotId: string;
  position: number;
  itemKey: string;
  event: string;
  value?: number | null;
};

function ev(
  snapshotId: string,
  position: number,
  itemKey: string,
  event: string = 'open',
  value?: number | null,
): EventInput {
  return value === undefined
    ? { snapshotId, position, itemKey, event }
    : { snapshotId, position, itemKey, event, value };
}

function send(
  auth: TestAuth | null,
  events: readonly unknown[],
  options: TestRequestOptions & { sessionId?: string } = {},
): Promise<TestResponse> {
  const { sessionId = newId(), ...rest } = options;
  return testApp.request.post(PATH, { auth, body: { sessionId, events }, ...rest });
}

async function counts(response: TestResponse): Promise<{ accepted: number; dropped: number }> {
  const text = await response.text();
  expect(response.status, text).toBe(200);
  return RecordFeedEventsResponseSchema.parse(JSON.parse(text));
}

async function expectEnvelope(response: TestResponse, code: ErrorCode): Promise<unknown> {
  expect(response.status).toBe(ERROR_CODES[code].status);
  expect(response.headers.get('x-request-id')).toMatch(UUID_PATTERN);
  const body: unknown = await response.json();
  expect(ErrorEnvelopeSchema.safeParse(body).success).toBe(true);
  expect(body).toMatchObject({ error: { code, message: ERROR_CODES[code].message } });
  return body;
}

type EventRow = {
  snapshot_id: string | null;
  session_id: string | null;
  item_key: string;
  card_type: string;
  position: number | null;
  event: string;
  value: number | null;
  explore: boolean;
  arm: string | null;
  model_version: string | null;
  platform: string | null;
};

async function eventRows(userId: string): Promise<EventRow[]> {
  return db.execute<EventRow>(
    sql`select snapshot_id, session_id, item_key, card_type, position, event, value, explore, arm,
               model_version, platform
        from feed_events where user_id = ${userId}::uuid order by id`,
    'objects',
  );
}

async function seenKeys(userId: string): Promise<string[]> {
  const rows = await db.execute<{ item_key: string }>(
    sql`select item_key from feed_seen where user_id = ${userId}::uuid order by item_key`,
    'objects',
  );
  return rows.map((row) => row.item_key);
}

async function weights(userId: string): Promise<Map<string, number>> {
  const rows = await db.execute<{ kind: string; key: string; weight: number | string }>(
    sql`select kind, key, weight from user_affinities where user_id = ${userId}::uuid`,
    'objects',
  );
  return new Map(rows.map((row) => [`${row.kind}:${row.key}`, Number(row.weight)]));
}

function expectWeights(actual: ReadonlyMap<string, number>, expected: Record<string, number>) {
  expect([...actual.keys()].sort()).toEqual(Object.keys(expected).sort());
  for (const [key, weight] of Object.entries(expected)) {
    expect(actual.get(key), key).toBeCloseTo(weight, 6);
  }
}

/** Every row of the four tables this route writes, for the user. */
async function footprint(userId: string): Promise<string> {
  const [row] = await db.execute<{ text: string }>(
    sql`select (select count(*) from feed_events where user_id = ${userId}::uuid)::text || '/' ||
               (select count(*) from feed_seen where user_id = ${userId}::uuid)::text || '/' ||
               (select coalesce(string_agg(kind || ':' || key || '=' || weight::text, ',' order by kind, key), '')
                from user_affinities where user_id = ${userId}::uuid) as text`,
    'objects',
  );
  return row?.text ?? '';
}

async function setEventsSwitch(enabled: boolean): Promise<void> {
  await db.execute(sql`update app_flags set enabled = ${enabled} where key = 'feed_events_on'`);
  flagsOf(testApp.deps).invalidate();
}

function posts(count: number): FeedSnapshotItem[] {
  return Array.from({ length: count }, () => postSnapshotItem(newId()));
}

describe('POST /v1/feed/events', () => {
  it('ok', async () => {
    const v = await member();
    const items = posts(3);
    const id = await snapshot(v.id, items);
    const response = await send(
      v.auth,
      items.map((item, position) => ev(id, position, item.key, 'impression')),
    );
    expect(response.headers.get('content-type')).toContain('application/json');
    expect(await counts(response)).toStrictEqual({ accepted: 3, dropped: 0 });
    expect(await eventRows(v.id)).toHaveLength(3);
  });

  it('100 events are accepted', async () => {
    const v = await member();
    const items = posts(LIMITS.feedEventsPerBatch);
    const id = await snapshot(v.id, items);
    const events = items.map((item, position) => ev(id, position, item.key, 'impression'));
    expect(await counts(await send(v.auth, events))).toStrictEqual({
      accepted: LIMITS.feedEventsPerBatch,
      dropped: 0,
    });
    expect(await eventRows(v.id)).toHaveLength(LIMITS.feedEventsPerBatch);
  });

  it('a batch of 101 is refused', async () => {
    const v = await member();
    const items = posts(LIMITS.feedEventsPerBatch + 1);
    const id = await snapshot(v.id, items);
    const events = items.map((item, position) => ev(id, position, item.key, 'impression'));
    await expectEnvelope(await send(v.auth, events), 'invalid_request');
    expect(await footprint(v.id)).toBe('0/0/');
  });

  it('the seventh batch in a minute gets 429', async () => {
    const v = await member();
    const items = posts(1);
    const id = await snapshot(v.id, items);
    const batch = [ev(id, 0, items[0]?.key ?? '', 'impression')];
    for (let i = 0; i < BATCHES_PER_MINUTE; i += 1) {
      expect((await send(v.auth, batch)).status).toBe(200);
    }
    const refused = await send(v.auth, batch);
    await expectEnvelope(refused, 'rate_limited');
    expect(Number(refused.headers.get('retry-after'))).toBeGreaterThan(0);
    expect(await eventRows(v.id)).toHaveLength(BATCHES_PER_MINUTE);
  });

  it("an event naming another user's snapshot is dropped", async () => {
    const v = await member();
    const owner = await member();
    const items = [runAgainstSnapshotItem(newId(), SCHOOL_BOARD)];
    const theirs = await snapshot(owner.id, items);
    const key = items[0]?.key ?? '';
    const result = await counts(
      await send(v.auth, [ev(theirs, 0, key, 'impression'), ev(theirs, 0, key, 'like')]),
    );
    expect(result).toStrictEqual({ accepted: 0, dropped: 2 });
    expect(await footprint(v.id)).toBe('0/0/');
    expect(await footprint(owner.id)).toBe('0/0/');
  });

  it('drops what does not match', async () => {
    const v = await member();
    const items = posts(2);
    const live = await snapshot(v.id, items);
    const oldAt = new Date(Date.now() - 25 * HOUR_MS);
    const old = await snapshot(v.id, items, { id: idAt(oldAt), createdAt: oldAt });
    const [first, second] = items;
    const result = await counts(
      await send(v.auth, [
        ev(live, 0, first?.key ?? '', 'open'),
        // A snapshot older than 24 hours.
        ev(old, 0, first?.key ?? '', 'open'),
        // A key that is not the item's.
        ev(live, 0, second?.key ?? '', 'open'),
        // A position past the end.
        ev(live, 2, first?.key ?? '', 'open'),
      ]),
    );
    expect(result).toStrictEqual({ accepted: 1, dropped: 3 });
    const rows = await eventRows(v.id);
    expect(rows.map((row) => [row.snapshot_id, row.position, row.item_key])).toStrictEqual([
      [live, 0, first?.key],
    ]);
  });

  it('a carousel member key is accepted', async () => {
    const v = await member();
    const officeIds = [newId(), newId(), newId()];
    const outside = newId();
    const items = [spotlightSnapshotItem('schools', officeIds), paidSnapshotItem(officeIds)];
    const id = await snapshot(v.id, items);
    const member1 = officeItemKey(officeIds[1] ?? '');
    const member2 = officeItemKey(officeIds[2] ?? '');
    const result = await counts(
      await send(v.auth, [
        ev(id, 0, member1, 'open'),
        ev(id, 0, officeItemKey(outside), 'open'),
        ev(id, 1, member2, 'follow'),
        ev(id, 1, officeItemKey(outside), 'follow'),
      ]),
    );
    expect(result).toStrictEqual({ accepted: 2, dropped: 2 });
    const rows = await eventRows(v.id);
    expect(rows.map((row) => [row.item_key, row.card_type, row.position])).toStrictEqual([
      [member1, 'issue_spotlight', 0],
      [member2, 'paid_offices', 1],
    ]);
    // The carousel's own ids, not the member office's: the spotlight names its issue, and a paid
    // offices carousel names neither an issue nor an office type.
    expectWeights(await weights(v.id), {
      'issue:schools': 0.02,
      'card_type:issue_spotlight': 0.02,
      'card_type:paid_offices': 0.06,
    });
  });

  it('event names', async () => {
    const v = await member();
    const items = posts(FEED_BATCH_EVENTS.length);
    const id = await snapshot(v.id, items);
    const events = FEED_BATCH_EVENTS.map((name, position) =>
      ev(id, position, items[position]?.key ?? '', name, name === 'dwell' ? 1200 : undefined),
    );
    expect(FEED_BATCH_EVENTS).toHaveLength(11);
    expect(await counts(await send(v.auth, events))).toStrictEqual({ accepted: 11, dropped: 0 });
    expect((await eventRows(v.id)).map((row) => row.event)).toStrictEqual([...FEED_BATCH_EVENTS]);
    // hide is sent only by E-FEED-03 (D-486); an unknown name is refused too.
    const key = items[0]?.key ?? '';
    await expectEnvelope(await send(v.auth, [ev(id, 0, key, 'hide')]), 'invalid_request');
    await expectEnvelope(await send(v.auth, [ev(id, 0, key, 'swipe')]), 'invalid_request');
    expect(await eventRows(v.id)).toHaveLength(11);
  });

  it('dwell needs a value', async () => {
    const v = await member();
    const items = posts(6);
    const id = await snapshot(v.id, items);
    const key = items[0]?.key ?? '';
    const cases: unknown[][] = [
      [ev(id, 0, key, 'dwell')],
      [ev(id, 0, key, 'dwell', null)],
      [ev(id, 0, key, 'dwell', FEED_DWELL_MAX_MS + 1)],
      [ev(id, 0, key, 'open', 1200)],
    ];
    for (const events of cases) {
      const body = await expectEnvelope(await send(v.auth, events), 'invalid_request');
      expect(JSON.stringify(body), JSON.stringify(events)).toContain('value');
    }
    // Six distinct snapshot ids in one batch.
    const six = Array.from({ length: 6 }, () => ev(newId(), 0, key, 'impression'));
    await expectEnvelope(await send(v.auth, six), 'invalid_request');
    // The edges pass.
    expect(
      await counts(
        await send(v.auth, [
          ev(id, 0, key, 'dwell', FEED_DWELL_MAX_MS),
          ev(id, 0, key, 'dwell', 0),
          ev(id, 0, key, 'open', null),
        ]),
      ),
    ).toStrictEqual({ accepted: 3, dropped: 0 });
    expect(await eventRows(v.id)).toHaveLength(3);
  });

  it('what is stored', async () => {
    const v = await member();
    const officeId = newId();
    const items = [
      postSnapshotItem(newId()),
      runAgainstSnapshotItem(officeId, { ...SCHOOL_BOARD, explore: true }),
    ];
    const id = await snapshot(v.id, items, { arm: 'model', modelVersion: 'a+b+c' });
    const sessionId = newId();
    const key = officeItemKey(officeId);
    expect(
      await counts(
        await send(v.auth, [ev(id, 1, key, 'dwell', 4321), ev(id, 1, key, 'bookmark')], {
          sessionId,
          client: 'ios/1.0.0',
        }),
      ),
    ).toStrictEqual({ accepted: 2, dropped: 0 });
    const common = {
      snapshot_id: id,
      session_id: sessionId,
      item_key: key,
      card_type: 'run_against',
      position: 1,
      explore: true,
      arm: 'model',
      model_version: 'a+b+c',
      platform: 'ios',
    };
    expect(await eventRows(v.id)).toStrictEqual([
      { ...common, event: 'dwell', value: 4321 },
      { ...common, event: 'bookmark', value: null },
    ]);
    // The server stamps the time.
    const [stamped] = await db.execute<{ fresh: boolean }>(
      sql`select bool_and(created_at > now() - interval '1 minute') as fresh
          from feed_events where user_id = ${v.id}::uuid`,
      'objects',
    );
    expect(stamped?.fresh).toBe(true);
  });

  it('events from a page carry the item', async () => {
    const v = await member();
    const officeId = newId();
    const items = [postSnapshotItem(newId()), runAgainstSnapshotItem(officeId, SCHOOL_BOARD)];
    const id = await snapshot(v.id, items);
    // The office page reports its follow with the item that opened it.
    const key = officeItemKey(officeId);
    expect(await counts(await send(v.auth, [ev(id, 1, key, 'follow')]))).toStrictEqual({
      accepted: 1,
      dropped: 0,
    });
    const [row] = await eventRows(v.id);
    expect(row).toMatchObject({ event: 'follow', card_type: 'run_against', item_key: key });
    expectWeights(await weights(v.id), {
      'issue:schools': 0.06,
      'office_type:school-board': 0.06,
      'card_type:run_against': 0.06,
    });
  });

  it('impressions mark seen', async () => {
    const v = await member();
    const items = posts(2);
    const id = await snapshot(v.id, items);
    const [first, second] = items;
    const key = first?.key ?? '';
    await counts(
      await send(v.auth, [
        ev(id, 0, key, 'impression'),
        ev(id, 0, key, 'impression'),
        ev(id, 1, second?.key ?? '', 'open'),
      ]),
    );
    // Only impressions mark an item seen, each key once.
    expect(await seenKeys(v.id)).toStrictEqual([key]);
    await db.execute(
      sql`update feed_seen set last_shown_at = now() - interval '2 days'
          where user_id = ${v.id}::uuid`,
    );
    await counts(await send(v.auth, [ev(id, 0, key, 'impression')]));
    const [row] = await db.execute<{ fresh: boolean; created_before: boolean }>(
      sql`select last_shown_at > now() - interval '1 minute' as fresh,
                 created_at <= last_shown_at as created_before
          from feed_seen where user_id = ${v.id}::uuid`,
      'objects',
    );
    expect(row).toStrictEqual({ fresh: true, created_before: true });
    expect(await seenKeys(v.id)).toStrictEqual([key]);
  });

  it('affinity steps', async () => {
    const steps: Array<[string, number | undefined, number]> = [
      ['open', undefined, 0.02],
      ['like', undefined, 0.03],
      ['comment', undefined, 0.04],
      ['repost', undefined, 0.05],
      ['share', undefined, 0.05],
      ['follow', undefined, 0.06],
      ['bookmark', undefined, 0.06],
      ['help', undefined, 0.06],
      ['run', undefined, 0.1],
      ['dwell', 3001, 0.01],
      ['dwell', 3000, 0],
      ['impression', undefined, 0],
    ];
    for (const [name, value, step] of steps) {
      const v = await member();
      const items = [runAgainstSnapshotItem(newId(), SCHOOL_BOARD)];
      const id = await snapshot(v.id, items);
      await counts(await send(v.auth, [ev(id, 0, items[0]?.key ?? '', name, value)]));
      const expected =
        step === 0
          ? {}
          : {
              'issue:schools': step,
              'office_type:school-board': step,
              'card_type:run_against': step,
            };
      expectWeights(await weights(v.id), expected);
    }
    // An item whose issue and office type are null steps only its card type.
    const v = await member();
    const items = posts(1);
    const id = await snapshot(v.id, items);
    await counts(await send(v.auth, [ev(id, 0, items[0]?.key ?? '', 'like')]));
    expectWeights(await weights(v.id), { 'card_type:post': 0.03 });
  });

  it('affinity bounds', async () => {
    const v = await member();
    await insertUserAffinity(db, { userId: v.id, kind: 'issue', key: 'schools', weight: 0.48 });
    const items = [runAgainstSnapshotItem(newId(), SCHOOL_BOARD)];
    const id = await snapshot(v.id, items);
    await counts(await send(v.auth, [ev(id, 0, items[0]?.key ?? '', 'follow')]));
    expectWeights(await weights(v.id), {
      'issue:schools': 0.5,
      'office_type:school-board': 0.06,
      'card_type:run_against': 0.06,
    });
  });

  it('personalisation off', async () => {
    const v = await member({ personalize: false });
    await insertUserAffinity(db, { userId: v.id, kind: 'issue', key: 'schools', weight: 0.2 });
    const items = [runAgainstSnapshotItem(newId(), SCHOOL_BOARD)];
    const id = await snapshot(v.id, items);
    const key = items[0]?.key ?? '';
    expect(
      await counts(await send(v.auth, [ev(id, 0, key, 'impression'), ev(id, 0, key, 'run')])),
    ).toStrictEqual({ accepted: 2, dropped: 0 });
    expect((await eventRows(v.id)).map((row) => row.event)).toStrictEqual(['impression', 'run']);
    expect(await seenKeys(v.id)).toStrictEqual([key]);
    expectWeights(await weights(v.id), { 'issue:schools': 0.2 });
  });

  it('events switch', async () => {
    const v = await member();
    const items = [runAgainstSnapshotItem(newId(), SCHOOL_BOARD)];
    const id = await snapshot(v.id, items);
    const key = items[0]?.key ?? '';
    await setEventsSwitch(false);
    expect(
      await counts(await send(v.auth, [ev(id, 0, key, 'impression'), ev(id, 0, key, 'like')])),
    ).toStrictEqual({ accepted: 2, dropped: 0 });
    expect(await eventRows(v.id)).toStrictEqual([]);
    // feed_seen and the affinities ignore the switch (PC3C-24).
    expect(await seenKeys(v.id)).toStrictEqual([key]);
    expectWeights(await weights(v.id), {
      'issue:schools': 0.03,
      'office_type:school-board': 0.03,
      'card_type:run_against': 0.03,
    });
  });

  it('requires a session', async () => {
    const items = posts(1);
    const owner = await member();
    const id = await snapshot(owner.id, items);
    const batch = [ev(id, 0, items[0]?.key ?? '', 'impression')];
    await expectEnvelope(await send(null, batch), 'unauthenticated');
    const now = testApp.deps.clock.now();
    const expired = await signIn(db, owner, 'bearer', {
      authenticatedAt: new Date(now.getTime() - 100 * DAY_MS),
      expiresAt: new Date(now.getTime() - MINUTE_MS),
    });
    await expectEnvelope(await send(expired, batch), 'unauthenticated');
    const deleted = await signIn(db, owner, 'bearer');
    await db.delete(sessions).where(eq(sessions.userId, owner.id));
    await expectEnvelope(await send(deleted, batch), 'unauthenticated');
    expect(await footprint(owner.id)).toBe('0/0/');
  });

  it('needs finished onboarding', async () => {
    const v = await member({ onboardingStep: 'issues', onboardedAt: null });
    const items = posts(1);
    const id = await snapshot(v.id, items);
    await expectEnvelope(
      await send(v.auth, [ev(id, 0, items[0]?.key ?? '', 'impression')]),
      'onboarding_incomplete',
    );
    expect(await footprint(v.id)).toBe('0/0/');
  });

  it('checks origin on cookie writes', async () => {
    const row = await insertUser(db);
    const cookie = await signIn(db, row, 'cookie');
    const items = posts(1);
    const id = await snapshot(row.id, items);
    const batch = [ev(id, 0, items[0]?.key ?? '', 'impression')];
    await expectEnvelope(await send(cookie, batch, { origin: null }), 'origin_rejected');
    await expectEnvelope(
      await send(cookie, batch, { origin: 'https://elsewhere.example.test' }),
      'origin_rejected',
    );
    await expectEnvelope(
      await send(cookie, batch, { client: 'ios/1.4.0', origin: testApp.deps.env.PUBLIC_URL }),
      'origin_rejected',
    );
    expect(await footprint(row.id)).toBe('0/0/');
    expect(await counts(await send(cookie, batch))).toStrictEqual({ accepted: 1, dropped: 0 });
    expect((await eventRows(row.id)).map((event) => event.platform)).toStrictEqual(['web']);
    const bearer = await signIn(db, row, 'bearer');
    expect(await counts(await send(bearer, batch, { origin: null }))).toStrictEqual({
      accepted: 1,
      dropped: 0,
    });
  });

  it('suspended accounts cannot write', async () => {
    const v = await member({
      status: 'suspended',
      suspendedAt: testApp.deps.clock.now(),
      suspendedReason: 'spam',
    });
    const items = posts(1);
    const id = await snapshot(v.id, items);
    await expectEnvelope(
      await send(v.auth, [ev(id, 0, items[0]?.key ?? '', 'like')]),
      'account_suspended',
    );
    expect(await footprint(v.id)).toBe('0/0/');
  });

  it('rejects invalid input', async () => {
    const v = await member();
    const items = posts(1);
    const id = await snapshot(v.id, items);
    const key = items[0]?.key ?? '';
    const good = ev(id, 0, key, 'impression');
    const bodies: Array<[unknown, string]> = [
      [{ events: [good] }, 'sessionId'],
      [{ sessionId: 'not-a-uuid', events: [good] }, 'sessionId'],
      [{ sessionId: newId() }, 'events'],
      [{ sessionId: newId(), events: [] }, 'events'],
      [{ sessionId: newId(), events: 'x' }, 'events'],
      [{ sessionId: newId(), events: [{ ...good, snapshotId: undefined }] }, 'snapshotId'],
      [{ sessionId: newId(), events: [{ ...good, snapshotId: 'x' }] }, 'snapshotId'],
      [{ sessionId: newId(), events: [{ ...good, position: undefined }] }, 'position'],
      [{ sessionId: newId(), events: [{ ...good, position: '0' }] }, 'position'],
      [{ sessionId: newId(), events: [{ ...good, position: -1 }] }, 'position'],
      [{ sessionId: newId(), events: [{ ...good, position: 300 }] }, 'position'],
      [{ sessionId: newId(), events: [{ ...good, position: 1.5 }] }, 'position'],
      [{ sessionId: newId(), events: [{ ...good, itemKey: undefined }] }, 'itemKey'],
      [{ sessionId: newId(), events: [{ ...good, itemKey: 7 }] }, 'itemKey'],
      [{ sessionId: newId(), events: [{ ...good, itemKey: 'post:nope' }] }, 'itemKey'],
      [{ sessionId: newId(), events: [{ ...good, event: undefined }] }, 'event'],
      [{ sessionId: newId(), events: [{ ...good, event: 3 }] }, 'event'],
      [{ sessionId: newId(), events: [{ ...good, event: 'dwell', value: -1 }] }, 'value'],
      [{ sessionId: newId(), events: [{ ...good, event: 'dwell', value: 'x' }] }, 'value'],
    ];
    for (const [body, field] of bodies) {
      // A minute of its own for each request: six batches a minute are allowed.
      testApp.deps.clock.advance(MINUTE_MS);
      const response = await testApp.request.post(PATH, { auth: v.auth, body });
      const envelope = await expectEnvelope(response, 'invalid_request');
      expect(JSON.stringify(envelope), JSON.stringify(body)).toContain(field);
    }
    const malformed = await testApp.app.request(
      new URL(PATH, testApp.deps.env.PUBLIC_URL).toString(),
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${v.auth.token}`,
          'Content-Type': 'application/json',
          'X-OS-Client': 'ios/1.4.0',
        },
        body: '{"sessionId":',
      },
    );
    expect(malformed.status).toBe(400);
    expect(await malformed.json()).toMatchObject({ error: { code: 'invalid_request' } });
    expect(await footprint(v.id)).toBe('0/0/');
  });

  it('envelope on every error', async () => {
    const v = await member();
    const items = posts(1);
    const id = await snapshot(v.id, items);
    const batch = [ev(id, 0, items[0]?.key ?? '', 'impression')];
    await expectEnvelope(await send(v.auth, []), 'invalid_request');
    await expectEnvelope(await send(null, batch), 'unauthenticated');
    const midway = await member({ onboardingStep: 'location', onboardedAt: null });
    await expectEnvelope(await send(midway.auth, batch), 'onboarding_incomplete');
    const cookie = await signIn(db, { id: v.id }, 'cookie');
    await expectEnvelope(await send(cookie, batch, { origin: null }), 'origin_rejected');
    const suspended = await member({
      status: 'suspended',
      suspendedAt: testApp.deps.clock.now(),
      suspendedReason: 'spam',
    });
    await expectEnvelope(await send(suspended.auth, batch), 'account_suspended');
    const limited = await member();
    const now = testApp.deps.clock.now();
    await insertRateCounter(db, {
      key: `u:${limited.id}:feed_ev:1m`,
      windowStart: new Date(Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS),
      count: BATCHES_PER_MINUTE,
    });
    await expectEnvelope(await send(limited.auth, batch), 'rate_limited');
  });

  it('rate-limited', async () => {
    const v = await member();
    const items = posts(1);
    const id = await snapshot(v.id, items);
    const now = testApp.deps.clock.now();
    const windowStart = new Date(Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS);
    await insertRateCounter(db, {
      key: `u:${v.id}:feed_ev:1m`,
      windowStart,
      count: BATCHES_PER_MINUTE,
    });
    const response = await send(v.auth, [ev(id, 0, items[0]?.key ?? '', 'impression')]);
    await expectEnvelope(response, 'rate_limited');
    const left = Math.ceil((windowStart.getTime() + MINUTE_MS - now.getTime()) / SECOND_MS);
    expect(response.headers.get('retry-after')).toBe(String(left));
    expect(await footprint(v.id)).toBe('0/0/');
  });

  it('acts only on own resources', async () => {
    const v = await member();
    const owner = await member();
    await insertUserAffinity(db, { userId: owner.id, kind: 'issue', key: 'schools', weight: 0.1 });
    const items = [runAgainstSnapshotItem(newId(), SCHOOL_BOARD)];
    const theirs = await snapshot(owner.id, items);
    const before = await footprint(owner.id);
    const key = items[0]?.key ?? '';
    expect(
      await counts(
        await send(v.auth, [
          ev(theirs, 0, key, 'impression'),
          ev(theirs, 0, key, 'run'),
          ev(theirs, 0, key, 'dwell', 5000),
        ]),
      ),
    ).toStrictEqual({ accepted: 0, dropped: 3 });
    expect(await footprint(owner.id)).toBe(before);
    expect(await footprint(v.id)).toBe('0/0/');
  });
});
