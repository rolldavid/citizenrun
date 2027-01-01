import { randomUUID } from 'node:crypto';
import { users } from '@citizenrun/db';
import {
  idAt,
  insertFeedSnapshot,
  insertOffice,
  insertPost,
  insertUpload,
  insertUser,
  withFeedOpen,
} from '@citizenrun/db/testing';
import {
  ERROR_CODES,
  KillSwitchesSchema,
  LEGAL_VERSIONS,
  ModerateTextPayloadSchema,
  SET_LOCATION_ITEM_KEY,
  newId,
} from '@citizenrun/shared';
import type { ErrorCode, KillSwitches } from '@citizenrun/shared';
import { eq, sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createTestApp } from '../testing/app.ts';
import type { TestApp } from '../testing/app.ts';
import { signIn } from '../testing/auth.ts';
import { queuedJobs } from '../testing/jobs.ts';
import type { TestAuth, TestResponse } from '../testing/request.ts';

// What the app does with the feed open; feed-closed.int.test.ts holds what it does without.
withFeedOpen();

// TEST-flags (CTL-56): each kill switch, turned off as the admin toggle (E-ADM-39) writes
// its app_flags row, refuses its action on the server once the 30-second flag cache has passed,
// and GET /v1/me carries the switch off with its message.

const SECOND_MS = 1000;
const DAY_MS = 24 * 60 * 60 * SECOND_MS;
// The server flag helper's cache (T-app_flags).
const FLAG_CACHE_MS = 30_000;
const IOS = 'ios/1.4.0';
const WEB = 'web/1.4.0';
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const POST_VIDEO = {
  kind: 'video',
  purpose: 'post',
  contentType: 'video/mp4',
  size: 5_000_000,
} as const;
const POST_PHOTO = {
  kind: 'photo',
  purpose: 'post',
  contentType: 'image/jpeg',
  size: 500_000,
} as const;

type FlagKey =
  | 'signups_open'
  | 'posting_open'
  | 'shares_open'
  | 'uploads_open'
  | 'web_video_open'
  | 'protected_chats'
  | 'protected_files'
  | 'protected_groups'
  | 'protected_linking'
  | 'protected_recovery'
  | 'ai_screening_on';

// Each request comes from an address of its own (TEST-NET-3), so no per-address window is shared.
let nextHost = 1;
function freshIp(): string {
  const ip = `203.0.113.${String(nextHost)}`;
  nextHost = (nextHost % 254) + 1;
  return ip;
}

type Member = { id: string; auth: TestAuth; cookie: TestAuth };

/** An onboarded user `ageMs` old, signed in by bearer (an ios phone) and by cookie (the web). */
async function member(testApp: TestApp, ageMs = 30 * DAY_MS): Promise<Member> {
  const { db, clock } = testApp.deps;
  const createdAt = new Date(clock.now().getTime() - ageMs);
  const user = await insertUser(db, { createdAt, onboardedAt: createdAt });
  return {
    id: user.id,
    auth: await signIn(db, user, 'bearer'),
    cookie: await signIn(db, user, 'cookie'),
  };
}

/** The admin toggle's write of E-ADM-39, by a factory admin, bound to the test clock. */
async function setFlag(
  testApp: TestApp,
  adminId: string,
  key: FlagKey,
  enabled: boolean,
  message: string | null,
): Promise<void> {
  const now = testApp.deps.clock.now();
  await testApp.deps.db.execute(
    sql`update app_flags
        set enabled = ${enabled}, message = ${message}, updated_by = ${adminId}::uuid,
            updated_at = ${now.toISOString()}::timestamptz
        where key = ${key}`,
  );
}

async function expectRefused(response: TestResponse, code: ErrorCode): Promise<void> {
  expect(response.status).toBe(ERROR_CODES[code].status);
  expect(response.headers.get('x-request-id')).toMatch(UUID_PATTERN);
  expect(await response.json()).toEqual({
    error: { code, message: ERROR_CODES[code].message, fields: expect.any(Object) },
  });
}

async function createPost(testApp: TestApp, viewer: Member): Promise<TestResponse> {
  const upload = await insertUpload(testApp.deps.db, { userId: viewer.id, purpose: 'post' });
  return testApp.request.post('/v1/posts', {
    auth: viewer.auth,
    client: IOS,
    ip: freshIp(),
    body: {
      id: idAt(testApp.deps.clock.now()),
      caption: 'Fixture caption.',
      media: [{ uploadKey: upload.key }],
    },
  });
}

/** Shares a new office, so no share leads to an earlier one. */
async function createShare(testApp: TestApp, viewer: Member): Promise<TestResponse> {
  const office = await insertOffice(testApp.deps.db);
  return testApp.request.post('/v1/shares', {
    auth: viewer.auth,
    client: IOS,
    ip: freshIp(),
    body: { id: idAt(testApp.deps.clock.now()), type: 'office', key: office.id },
  });
}

function listDevices(testApp: TestApp, viewer: Member): Promise<TestResponse> {
  return testApp.request.get('/v1/chat-devices', {
    auth: viewer.auth,
    client: IOS,
    ip: freshIp(),
  });
}

function askForFile(testApp: TestApp, viewer: Member): Promise<TestResponse> {
  return testApp.request.post('/v1/chat-files', {
    auth: viewer.auth,
    client: IOS,
    ip: freshIp(),
    body: { chat: null, sealedBytes: 20 },
  });
}

function sendTreePiece(testApp: TestApp, viewer: Member): Promise<TestResponse> {
  return testApp.request.post('/v1/chat-trees', {
    auth: viewer.auth,
    client: IOS,
    ip: freshIp(),
    body: { pieces: ['AAAA'] },
  });
}

function askToLink(testApp: TestApp, viewer: Member): Promise<TestResponse> {
  return testApp.request.post('/v1/chat-devices/pairings', {
    auth: viewer.auth,
    client: IOS,
    ip: freshIp(),
    body: { request: randomUUID(), offer: 'AAAA' },
  });
}

function readCopy(testApp: TestApp, viewer: Member): Promise<TestResponse> {
  return testApp.request.get('/v1/chat-copy', { auth: viewer.auth, client: IOS, ip: freshIp() });
}

async function createComment(
  testApp: TestApp,
  viewer: Member,
  postId: string,
): Promise<TestResponse> {
  return testApp.request.post(`/v1/posts/${postId}/comments`, {
    auth: viewer.auth,
    client: IOS,
    ip: freshIp(),
    body: { body: 'Fixture comment.' },
  });
}

async function createUpload(
  testApp: TestApp,
  auth: TestAuth,
  body: Record<string, unknown>,
  client: string,
): Promise<TestResponse> {
  return testApp.request.post('/v1/uploads', { auth, client, ip: freshIp(), body });
}

/** A sign-up through the email code (E-AUTH-01 and E-AUTH-02) for an address with no account. */
async function signUp(testApp: TestApp, email: string): Promise<TestResponse> {
  const started = await testApp.request.post('/v1/auth/email/start', {
    client: IOS,
    ip: freshIp(),
    body: { email },
  });
  expect(started.status).toBe(200);
  const { pendingToken } = await started.json<{ pendingToken: string }>();
  const code = testApp.fakes.mailer.codeFor(email) ?? '';
  expect(code).toMatch(/^[0-9]{6}$/);
  return testApp.request.post('/v1/auth/email/verify', {
    client: IOS,
    ip: freshIp(),
    body: {
      pendingToken,
      code,
      signup: {
        age: { method: 'none', sourceTier: null },
        agreements: {
          termsVersion: LEGAL_VERSIONS.terms,
          contentPolicyVersion: LEGAL_VERSIONS.content_policy,
          privacyPolicyVersion: LEGAL_VERSIONS.privacy_policy,
        },
        state: 'TX',
      },
    },
  });
}

async function accountCount(testApp: TestApp, email: string): Promise<number> {
  const rows = await testApp.deps.db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.email, email));
  return rows.length;
}

/** GET /v1/me's text and its `flags`. */
async function meFlags(
  testApp: TestApp,
  viewer: Member,
): Promise<{ text: string; flags: KillSwitches; keys: string[] }> {
  const response = await testApp.request.get('/v1/me', {
    auth: viewer.auth,
    client: IOS,
    ip: freshIp(),
  });
  expect(response.status).toBe(200);
  const text = await response.text();
  const parsed = JSON.parse(text) as { flags: unknown }; // checked by the schema below
  return {
    text,
    flags: KillSwitchesSchema.parse(parsed.flags),
    keys: Object.keys(parsed.flags as Record<string, unknown>).sort(), // an object the schema admitted
  };
}

type SwitchCase = {
  key: FlagKey;
  /** The key of `Me.flags` that carries the switch; null for a switch `Me` never sends. */
  meKey: keyof KillSwitches | null;
  /** While the switch is off: its action is refused, and what it does not stop goes on. */
  whileOff: (viewer: Member) => Promise<void>;
  /** Once it is on again: the action is accepted. */
  whenOn: (viewer: Member) => Promise<void>;
};

let nextAddress = 1;
function freshAddress(): string {
  const address = `fixture.signup.${String(nextAddress)}@example.test`;
  nextAddress += 1;
  return address;
}

function switchCases(testApp: TestApp, postId: string): SwitchCase[] {
  return [
    {
      key: 'signups_open',
      meKey: 'signupsOpen',
      whileOff: async () => {
        const email = freshAddress();
        await expectRefused(await signUp(testApp, email), 'signups_closed');
        expect(await accountCount(testApp, email)).toBe(0);
      },
      whenOn: async () => {
        const email = freshAddress();
        expect((await signUp(testApp, email)).status).toBe(200);
        expect(await accountCount(testApp, email)).toBe(1);
      },
    },
    {
      key: 'posting_open',
      meKey: 'postingOpen',
      whileOff: async (viewer) => {
        await expectRefused(await createPost(testApp, viewer), 'posting_paused');
        await expectRefused(await createComment(testApp, viewer, postId), 'posting_paused');
        await expectRefused(await createShare(testApp, viewer), 'posting_paused');
      },
      whenOn: async (viewer) => {
        expect((await createPost(testApp, viewer)).status).toBe(201);
        expect((await createComment(testApp, viewer, postId)).status).toBe(201);
      },
    },
    {
      // The switch of sharing alone: a post is still taken.
      key: 'shares_open',
      meKey: 'sharesOpen',
      whileOff: async (viewer) => {
        await expectRefused(await createShare(testApp, viewer), 'posting_paused');
        expect((await createPost(testApp, viewer)).status).toBe(201);
      },
      whenOn: async (viewer) => {
        expect((await createShare(testApp, viewer)).status).toBe(201);
      },
    },
    {
      key: 'protected_chats',
      meKey: 'protectedChats',
      whileOff: async (viewer) => {
        await expectRefused(await listDevices(testApp, viewer), 'protected_paused');
      },
      whenOn: async (viewer) => {
        // Open: there is only no list of devices yet.
        await expectRefused(await listDevices(testApp, viewer), 'not_found');
      },
    },
    {
      key: 'protected_files',
      meKey: 'protectedFiles',
      whileOff: async (viewer) => {
        await expectRefused(await askForFile(testApp, viewer), 'uploads_paused');
      },
      whenOn: async (viewer) => {
        // Open: this session has only no device that could send one.
        await expectRefused(await askForFile(testApp, viewer), 'device_not_active');
      },
    },
    {
      key: 'protected_groups',
      meKey: 'protectedGroups',
      whileOff: async (viewer) => {
        await expectRefused(await sendTreePiece(testApp, viewer), 'protected_paused');
      },
      whenOn: async (viewer) => {
        await expectRefused(await sendTreePiece(testApp, viewer), 'device_not_active');
      },
    },
    {
      key: 'protected_linking',
      meKey: 'protectedLinking',
      whileOff: async (viewer) => {
        await expectRefused(await askToLink(testApp, viewer), 'protected_paused');
      },
      whenOn: async (viewer) => {
        // Open: there is only no device yet that could let this one in.
        await expectRefused(await askToLink(testApp, viewer), 'list_changed');
      },
    },
    {
      key: 'protected_recovery',
      meKey: 'protectedRecovery',
      whileOff: async (viewer) => {
        await expectRefused(await readCopy(testApp, viewer), 'protected_paused');
      },
      whenOn: async (viewer) => {
        await expectRefused(await readCopy(testApp, viewer), 'device_not_active');
      },
    },
    {
      key: 'uploads_open',
      meKey: 'uploadsOpen',
      whileOff: async (viewer) => {
        await expectRefused(
          await createUpload(testApp, viewer.auth, POST_PHOTO, IOS),
          'uploads_paused',
        );
        await expectRefused(
          await createUpload(testApp, viewer.cookie, POST_VIDEO, WEB),
          'uploads_paused',
        );
      },
      whenOn: async (viewer) => {
        expect((await createUpload(testApp, viewer.auth, POST_PHOTO, IOS)).status).toBe(201);
      },
    },
    {
      key: 'web_video_open',
      meKey: 'webVideoOpen',
      whileOff: async (viewer) => {
        await expectRefused(
          await createUpload(testApp, viewer.cookie, POST_VIDEO, WEB),
          'web_video_paused',
        );
        // A phone's video and a web photo are still accepted.
        expect((await createUpload(testApp, viewer.auth, POST_VIDEO, IOS)).status).toBe(201);
        expect((await createUpload(testApp, viewer.cookie, POST_PHOTO, WEB)).status).toBe(201);
      },
      whenOn: async (viewer) => {
        expect((await createUpload(testApp, viewer.cookie, POST_VIDEO, WEB)).status).toBe(201);
      },
    },
    {
      // The API refuses nothing: a new account's caption is still taken and queued for screening,
      // and the worker makes no AI call while the switch is off (its own suite). Me never sends it.
      key: 'ai_screening_on',
      meKey: null,
      whileOff: async () => {
        const fresh = await member(testApp, DAY_MS);
        const response = await createPost(testApp, fresh);
        expect(response.status).toBe(201);
        const post = await response.json<{ id: string }>();
        const screens = (await queuedJobs(testApp.deps.db, 'moderate.text')).map((job) =>
          ModerateTextPayloadSchema.parse(job.data),
        );
        expect(screens).toContainEqual({
          kind: 'caption',
          targetId: post.id,
          reason: 'new_account',
        });
      },
      whenOn: async (viewer) => {
        expect((await createPost(testApp, viewer)).status).toBe(201);
      },
    },
  ];
}

const ME_KEYS = [
  'dmsOpen',
  'postingOpen',
  'protectedChats',
  'protectedFiles',
  'protectedGroups',
  'protectedLinking',
  'protectedOnly',
  'protectedRecovery',
  'sharesOpen',
  'signupsOpen',
  'uploadsOpen',
  'webVideoOpen',
];

describe('the kill switches', () => {
  it('kill switches', async () => {
    const testApp = await createTestApp();
    const { db, clock } = testApp.deps;
    const admin = await insertUser(db, { role: 'admin' });
    const viewer = await member(testApp);
    const post = await insertPost(db, { caption: 'Fixture post.' });
    // The switches the database starts with off.
    await setFlag(testApp, admin.id, 'shares_open', true, null);
    await setFlag(testApp, admin.id, 'protected_chats', true, null);
    await setFlag(testApp, admin.id, 'protected_files', true, null);
    await setFlag(testApp, admin.id, 'protected_groups', true, null);
    await setFlag(testApp, admin.id, 'protected_linking', true, null);
    await setFlag(testApp, admin.id, 'protected_recovery', true, null);

    for (const entry of switchCases(testApp, post.id)) {
      const message = `Fixture pause of ${entry.key}.`;
      await setFlag(testApp, admin.id, entry.key, false, message);
      clock.advance(FLAG_CACHE_MS);

      await entry.whileOff(viewer);

      const me = await meFlags(testApp, viewer);
      expect(me.keys, entry.key).toEqual(ME_KEYS);
      for (const key of ME_KEYS) {
        const state = me.flags[key as keyof KillSwitches]; // one of the keys checked above
        if (key === entry.meKey) {
          expect(state, entry.key).toEqual({ enabled: false, message });
        } else if (
          (key === 'protectedOnly' || key === 'protectedGroups') &&
          entry.key === 'protected_chats'
        ) {
          // Nobody has a protected chat here, so readable messages are taken again, and no group is private.
          expect(state, entry.key).toEqual({ enabled: false, message: null });
        } else {
          expect(state, `${entry.key}: ${key}`).toEqual({ enabled: true, message: null });
        }
      }
      if (entry.meKey === null) {
        // The switch and its message are not in Me at all.
        expect(me.text).not.toContain(message);
      }

      await setFlag(testApp, admin.id, entry.key, true, null);
      clock.advance(FLAG_CACHE_MS);
      await entry.whenOn(viewer);
      if (entry.meKey !== null) {
        expect((await meFlags(testApp, viewer)).flags[entry.meKey]).toEqual({
          enabled: true,
          message: null,
        });
      }
    }
  });

  it('logging switches', async () => {
    const testApp = await createTestApp();
    const { db, clock } = testApp.deps;
    // The feed's logged rows go to monthly partitions with no default one.
    await db.execute(sql`select os_ensure_month_partitions('feed_events', 2)`);
    await db.execute(sql`select os_ensure_month_partitions('feed_features', 2)`);
    const admin = await insertUser(db, { role: 'admin' });
    const viewer = await member(testApp);
    // A feature-logging snapshot whose one item every viewer without districts is served.
    const item = {
      key: SET_LOCATION_ITEM_KEY,
      type: 'set_location',
      reason: 'district',
      reason_ref: null,
      explore: false,
      issue_id: null,
      office_type_id: null,
      ref: {},
      score: 1,
      features: { term_r: 0.5 },
    };
    const snapshot = await insertFeedSnapshot(db, {
      userId: viewer.id,
      logFeatures: true,
      items: [item],
    });
    const rowsOf = async (table: 'feed_features' | 'feed_events'): Promise<number> => {
      const [row] = await db.execute<{ n: number }>(
        sql`select count(*)::int as n from ${sql.identifier(table)}
            where user_id = ${viewer.id}::uuid`,
        'objects',
      );
      return row?.n ?? 0;
    };
    const readPage = async (): Promise<void> => {
      const response = await testApp.request.get('/v1/feed', {
        auth: viewer.auth,
        client: IOS,
        ip: freshIp(),
      });
      expect(response.status).toBe(200);
      expect(await response.text()).toContain(snapshot.id);
    };
    const sendBatch = async (): Promise<void> => {
      const response = await testApp.request.post('/v1/feed/events', {
        auth: viewer.auth,
        client: IOS,
        ip: freshIp(),
        body: {
          sessionId: newId(),
          events: [
            { snapshotId: snapshot.id, position: 0, itemKey: SET_LOCATION_ITEM_KEY, event: 'open' },
          ],
        },
      });
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ accepted: 1, dropped: 0 });
    };
    // The admin toggle's statement of E-ADM-39, for a logging switch.
    const toggle = async (key: 'feed_features_on' | 'feed_events_on', enabled: boolean) => {
      await db.execute(
        sql`update app_flags set enabled = ${enabled}, updated_by = ${admin.id}::uuid,
                updated_at = now()
            where key = ${key}`,
      );
    };

    await toggle('feed_features_on', false);
    await toggle('feed_events_on', false);
    clock.advance(FLAG_CACHE_MS);
    await readPage();
    expect(await rowsOf('feed_features')).toBe(0);
    await sendBatch();
    expect(await rowsOf('feed_events')).toBe(0);

    await toggle('feed_features_on', true);
    await toggle('feed_events_on', true);
    clock.advance(FLAG_CACHE_MS);
    await readPage();
    expect(await rowsOf('feed_features')).toBe(1);
    await sendBatch();
    expect(await rowsOf('feed_events')).toBe(1);
  });

  it('cache', async () => {
    const testApp = await createTestApp();
    const { db, clock } = testApp.deps;
    const admin = await insertUser(db, { role: 'admin' });
    const viewer = await member(testApp);

    // An accepted post loads the flag cache at the clock's current time.
    expect((await createPost(testApp, viewer)).status).toBe(201);
    await setFlag(testApp, admin.id, 'posting_open', false, 'Fixture pause.');

    clock.advance(FLAG_CACHE_MS - 1);
    expect((await createPost(testApp, viewer)).status).toBe(201);
    clock.advance(1);
    await expectRefused(await createPost(testApp, viewer), 'posting_paused');
  });
});
