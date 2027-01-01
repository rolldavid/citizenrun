import { mkdtemp, open, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  bookmarks,
  districts,
  fieldReports,
  issues,
  markAccountDeleting,
  offices,
  passkeys,
  READ_PAGE_ROWS,
  userDistricts,
  users,
} from '@citizenrun/db';
import type { Db } from '@citizenrun/db';
import {
  getTestBucket,
  getTestDb,
  insertConsent,
  insertDeclaration,
  insertFeedHide,
  insertOffice,
  insertPost,
  insertUser,
  insertUserAffinity,
  noJobs,
  resetStorage,
} from '@citizenrun/db/testing';
import { ExportFileSchema, resolveNotificationSettings } from '@citizenrun/shared';
import type { ExportFile } from '@citizenrun/shared';
import { loadKeyRing } from '@citizenrun/shared/crypto';
import type { KeyRing } from '@citizenrun/shared/crypto';
import { mediaUrl } from '@citizenrun/shared/storage';
import { FakeClock, marker } from '@citizenrun/shared/testing';
import { asc, eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Bucket } from '../../lib/storage.ts';
import { testWorkerEnv } from '../../testing/env.ts';
import { insertEveryKind } from '../../testing/every-kind.ts';
import { ExportOwnerGoneError, writeExportFile } from './export-file.ts';
import type { FeatureSections } from './export-file.ts';

// The feature's sections, which J-account.export reads; these cases read the launch tables only.
const NO_FEATURE_ROWS: FeatureSections = {
  recordReportsFiled: [],
  repliesWritten: [],
  conversations: () => Promise.resolve(),
  rooms: [],
  roomMessages: () => Promise.resolve(),
};

const TEXT = 'Fixture \u00e9 \u6f22\u5b57 \ud83d\uddf3 "quoted" \\ and\nthe next line';

// Writes the file as the job does and reads it back.
async function buildExportFile(
  db: Db,
  media: Bucket,
  userId: string,
  now: Date,
  feature: FeatureSections,
  onPage: () => Promise<void> = () => Promise.resolve(),
): Promise<ExportFile> {
  const dir = await mkdtemp(join(tmpdir(), 'export-test-'));
  try {
    const path = join(dir, 'export.json');
    const file = await open(path, 'wx');
    let size: number;
    try {
      size = await writeExportFile(file, { db, media, userId, now, onPage }, feature);
    } finally {
      await file.close();
    }
    const text = await readFile(path, 'utf8');
    expect(size).toBe(Buffer.byteLength(text));
    const parsed = ExportFileSchema.parse(JSON.parse(text));
    // Nothing is in the file that the schema does not name, and its sections are in its order.
    expect(JSON.stringify(parsed)).toBe(text);
    return parsed;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

function testKeys(): KeyRing {
  const env = testWorkerEnv();
  return loadKeyRing(env.APP_SECRET, env.APP_SECRET_PREVIOUS);
}

async function userRow(userId: string): Promise<typeof users.$inferSelect> {
  const [row] = await getTestDb().select().from(users).where(eq(users.id, userId));
  if (row === undefined) {
    throw new Error('The fixture user is missing.');
  }
  return row;
}

beforeEach(async () => {
  await resetStorage();
});

describe('the export file', () => {
  it('holds every row of a history longer than a page, once and in order', async () => {
    const db = getTestDb();
    const media = await getTestBucket('media');
    const now = new FakeClock().now();
    const user = await insertUser(db);
    const other = await insertUser(db);
    const host = await insertPost(db, { authorId: other.id });
    const rows = 2 * READ_PAGE_ROWS + 1;
    const ids = (group: string): string[] =>
      Array.from(
        { length: rows },
        (_, i) => `${i.toString(16).padStart(8, '0')}-${group}-7000-8000-${user.id.slice(-12)}`,
      );
    const [postIds, commentIds] = [ids('0001'), ids('0002')];
    await db.execute(
      sql`insert into posts (id, author_id, kind, caption, status)
          select unnest(${sql.param(postIds)}::uuid[]), ${user.id}::uuid, 'post', ${TEXT}, 'live'`,
    );
    await db.execute(
      sql`insert into comments (id, post_id, author_id, body, status)
          select unnest(${sql.param(commentIds)}::uuid[]), ${host.id}::uuid, ${user.id}::uuid,
                 ${TEXT}, 'live'`,
    );
    await db.execute(
      sql`insert into likes (user_id, post_id, created_at)
          select ${user.id}::uuid, unnest(${sql.param(postIds)}::uuid[]), ${now.toISOString()}::timestamptz`,
    );
    // Tags of a post on each page.
    const tagged = [0, READ_PAGE_ROWS, rows - 1].map((i) => postIds[i] ?? '');
    for (const postId of tagged) {
      await db.execute(
        sql`insert into post_tags (post_id, target_type, target_id)
            values (${postId}::uuid, 'user', ${other.id}::uuid)`,
      );
    }
    let pages = 0;

    const file = await buildExportFile(db, media, user.id, now, NO_FEATURE_ROWS, () => {
      pages += 1;
      return Promise.resolve();
    });

    expect(file.posts.map((post) => post.id)).toEqual(postIds);
    expect(file.posts.filter((post) => post.tags.length > 0).map((post) => post.id)).toEqual(
      tagged,
    );
    expect(file.comments.map((comment) => comment.id)).toEqual(commentIds);
    expect(new Set(file.comments.map((comment) => comment.body))).toEqual(new Set([TEXT]));
    expect(file.likes.map((like) => like.postId)).toEqual(postIds);
    expect(pages).toBeGreaterThanOrEqual(9);
  });

  it('stops at the next page once the account is being deleted', async () => {
    const db = getTestDb();
    const media = await getTestBucket('media');
    const user = await insertUser(db);
    await insertPost(db, { authorId: user.id });
    let pages = 0;
    const writing = buildExportFile(
      db,
      media,
      user.id,
      new FakeClock().now(),
      NO_FEATURE_ROWS,
      async () => {
        pages += 1;
        await db.transaction((tx) => markAccountDeleting(tx, user.id, noJobs));
      },
    );
    await expect(writing).rejects.toThrow(ExportOwnerGoneError);
    expect(pages).toBe(1);
  });

  it('maps the account from its columns', async () => {
    const now = new FakeClock().now();
    const media = await getTestBucket('media');
    const kind = await insertEveryKind(getTestDb(), media, testKeys(), now);
    const user = await userRow(kind.user.id);
    expect(user.avatarKey).not.toBeNull();

    const file = await buildExportFile(getTestDb(), media, kind.user.id, now, NO_FEATURE_ROWS);

    expect(file.formatVersion).toBe(1);
    expect(file.generatedAt).toBe(now.toISOString());
    expect(file.account).toEqual({
      id: user.id,
      handle: user.handle,
      name: user.name,
      bio: user.bio,
      link: user.link,
      avatarUrl: await mediaUrl(media.client, media.bucket, user.avatarKey ?? '', now),
      email: user.email,
      locale: user.locale,
      status: user.status,
      dmPolicy: user.dmPolicy,
      tagPolicy: user.tagPolicy,
      personalize: user.personalize,
      acceptsHelp: user.acceptsHelp,
      notificationSettings: resolveNotificationSettings(user.notificationSettings),
      locationPrecision: user.locationPrecision,
      createdAt: user.createdAt.toISOString(),
      onboardedAt: user.onboardedAt?.toISOString() ?? null,
      age: {
        method: 'none',
        result: null,
        sourceTier: null,
        checkedAt: user.ageCheckedAt?.toISOString(),
      },
    });
    expect(file.account.avatarUrl).toContain(`/${user.avatarKey ?? ''}?`);
    expect(file.account.avatarUrl).toContain('X-Amz-Signature=');
    expect(ExportFileSchema.safeParse(file).success).toBe(true);
  });

  it('writes the result and the tier of a store signal age record', async () => {
    const now = new FakeClock().now();
    const user = await insertUser(
      getTestDb(),
      { ageMethod: 'store_signal', ageResult: 'adult', ageSourceTier: 'confirmed' },
      { now },
    );

    const file = await buildExportFile(
      getTestDb(),
      await getTestBucket('media'),
      user.id,
      now,
      NO_FEATURE_ROWS,
    );

    expect(file.account.age).toEqual({
      method: 'store_signal',
      result: 'adult',
      sourceTier: 'confirmed',
      checkedAt: user.ageCheckedAt?.toISOString(),
    });
    expect(ExportFileSchema.safeParse(file).success).toBe(true);
  });

  it('writes null for an avatar and an age record that do not exist', async () => {
    const now = new FakeClock().now();
    const user = await insertUser(
      getTestDb(),
      { ageMethod: null, ageResult: null, ageSourceTier: null, ageCheckedAt: null },
      { now },
    );

    const file = await buildExportFile(
      getTestDb(),
      await getTestBucket('media'),
      user.id,
      now,
      NO_FEATURE_ROWS,
    );

    expect(file.account.avatarUrl).toBeNull();
    expect(file.account.age).toBeNull();
    expect(file.account.bio).toBeNull();
    expect(file.signInMethods).toEqual([
      { provider: 'email', email: user.email, createdAt: user.createdAt.toISOString() },
    ]);
    expect(file.consents).toEqual([]);
    expect(file.issues).toEqual([]);
    expect(file.districts).toEqual([]);
    expect(file.follows).toEqual([]);
    expect(file.bookmarks).toEqual([]);
    expect(file.declarations).toEqual([]);
    expect(file.fieldReportsFiled).toEqual([]);
  });

  it('lists sign-in methods without their secrets', async () => {
    const now = new FakeClock().now();
    const media = await getTestBucket('media');
    const kind = await insertEveryKind(getTestDb(), media, testKeys(), now);
    const user = await userRow(kind.user.id);
    const keys = await getTestDb()
      .select()
      .from(passkeys)
      .where(eq(passkeys.userId, kind.user.id))
      .orderBy(asc(passkeys.createdAt));
    expect(keys.length).toBeGreaterThan(0);

    const file = await buildExportFile(getTestDb(), media, kind.user.id, now, NO_FEATURE_ROWS);

    expect(file.signInMethods).toEqual([
      { provider: 'email', email: kind.user.email, createdAt: user.createdAt.toISOString() },
      { provider: 'apple', email: kind.user.email, createdAt: now.toISOString() },
      { provider: 'google', email: kind.user.email, createdAt: now.toISOString() },
      ...keys.map(({ createdAt, removedAt }) => ({
        provider: removedAt === null ? 'passkey' : 'removed_passkey',
        email: null,
        createdAt: createdAt.toISOString(),
      })),
      { provider: 'waiting_passkey', email: null, createdAt: expect.any(String) },
    ]);
    const text = JSON.stringify(file.signInMethods);
    for (const { credentialId } of keys) {
      expect(text).not.toContain(credentialId);
    }
    for (const value of [kind.apple.subject, kind.apple.clientId, kind.apple.refreshToken]) {
      expect(text).not.toContain(value);
    }
  });

  it('lists every consent and issue', async () => {
    const now = new FakeClock().now();
    const media = await getTestBucket('media');
    const kind = await insertEveryKind(getTestDb(), media, testKeys(), now);
    const firstThree = await getTestDb()
      .select({ id: issues.id })
      .from(issues)
      .orderBy(asc(issues.sort))
      .limit(3);

    // An answer recorded while AI screening was asked is still the person's own record.
    await insertConsent(getTestDb(), {
      userId: kind.user.id,
      kind: 'ai_screening',
      version: '2026-11-25',
      granted: false,
    });

    const file = await buildExportFile(getTestDb(), media, kind.user.id, now, NO_FEATURE_ROWS);

    expect(file.consents.map((consent) => [consent.kind, consent.granted])).toEqual([
      ['terms', true],
      ['content_policy', true],
      ['privacy_policy', true],
      ['ai_screening', false],
    ]);
    for (const consent of file.consents) {
      expect(consent.platform).toBe('ios');
      expect(consent.version.length).toBeGreaterThan(0);
    }
    expect(file.issues).toEqual(
      firstThree.map((issue, index) => ({ issueId: issue.id, starred: index === 1 })),
    );
  });

  it("lists the user's districts with their names", async () => {
    const now = new FakeClock().now();
    const media = await getTestBucket('media');
    const kind = await insertEveryKind(getTestDb(), media, testKeys(), now);

    const file = await buildExportFile(getTestDb(), media, kind.user.id, now, NO_FEATURE_ROWS);

    expect(file.districts).toEqual([
      { id: kind.civic.districtIds[0], name: 'Fixture District One' },
      { id: kind.civic.districtIds[1], name: 'Fixture District Two' },
    ]);
  });

  it('lists follows', async () => {
    const now = new FakeClock().now();
    const media = await getTestBucket('media');
    const kind = await insertEveryKind(getTestDb(), media, testKeys(), now);

    const file = await buildExportFile(getTestDb(), media, kind.user.id, now, NO_FEATURE_ROWS);

    expect(file.follows).toEqual([
      { targetType: 'office', targetId: kind.civic.officeId, createdAt: now.toISOString() },
      { targetType: 'user', targetId: kind.social.friendId, createdAt: now.toISOString() },
    ]);
  });

  it('lists hidden items and feed weights', async () => {
    const now = new FakeClock().now();
    const media = await getTestBucket('media');
    const kind = await insertEveryKind(getTestDb(), media, testKeys(), now);
    // A second hide sorts after the first by its time, and the other user's hide is not listed.
    const later = new Date(now.getTime() + 60_000);
    const second = await insertFeedHide(getTestDb(), { userId: kind.user.id, createdAt: later });
    await insertFeedHide(getTestDb(), { userId: kind.other.id, createdAt: now });
    await insertUserAffinity(getTestDb(), {
      userId: kind.user.id,
      kind: 'card_type',
      key: 'run_against',
      weight: -0.25,
    });

    const file = await buildExportFile(getTestDb(), media, kind.user.id, now, NO_FEATURE_ROWS);

    expect(file.feedHides).toEqual([
      { itemKey: kind.feed.hiddenKey, createdAt: now.toISOString() },
      { itemKey: second.itemKey, createdAt: later.toISOString() },
    ]);
    expect(file.affinities.map((affinity) => [affinity.kind, affinity.key])).toEqual([
      ['card_type', 'run_against'],
      ['issue', 'schools'],
    ]);
    expect(file.affinities[0]?.weight).toBeCloseTo(-0.25, 6);
    expect(file.affinities[1]?.weight).toBeCloseTo(0.1, 6);
    expect(ExportFileSchema.parse(file)).toEqual(file);
  });

  it('lists bookmarks with the office slug', async () => {
    const now = new FakeClock().now();
    const media = await getTestBucket('media');
    const kind = await insertEveryKind(getTestDb(), media, testKeys(), now);
    const [office] = await getTestDb()
      .select({ slug: offices.slug })
      .from(offices)
      .where(eq(offices.id, kind.civic.officeId));

    const file = await buildExportFile(getTestDb(), media, kind.user.id, now, NO_FEATURE_ROWS);

    expect(file.bookmarks).toEqual([
      { officeId: kind.civic.officeId, slug: office?.slug, createdAt: now.toISOString() },
    ]);
  });

  it('lists the field reports the user filed', async () => {
    const now = new FakeClock().now();
    const media = await getTestBucket('media');
    const kind = await insertEveryKind(getTestDb(), media, testKeys(), now);

    const file = await buildExportFile(getTestDb(), media, kind.user.id, now, NO_FEATURE_ROWS);

    expect(file.fieldReportsFiled).toEqual([
      {
        officeId: kind.civic.officeId,
        field: null,
        message: `Fixture note ${marker()}`,
        sourceUrl: 'https://example.test/fixture-report',
        status: 'open',
        createdAt: now.toISOString(),
      },
    ]);
  });

  it("holds nothing of the second user's civic rows", async () => {
    const now = new FakeClock().now();
    const media = await getTestBucket('media');
    const kind = await insertEveryKind(getTestDb(), media, testKeys(), now);
    const theirDistricts = await getTestDb()
      .select({ id: districts.id, name: districts.name })
      .from(userDistricts)
      .innerJoin(districts, eq(districts.id, userDistricts.districtId))
      .where(eq(userDistricts.userId, kind.other.id));
    const theirBookmarks = await getTestDb()
      .select({ officeId: bookmarks.officeId })
      .from(bookmarks)
      .where(eq(bookmarks.userId, kind.other.id));
    const theirReports = await getTestDb()
      .select({ officeId: fieldReports.officeId })
      .from(fieldReports)
      .where(eq(fieldReports.userId, kind.other.id));
    expect(theirDistricts).toHaveLength(1);
    expect(theirBookmarks).toHaveLength(1);
    expect(theirReports).toHaveLength(1);

    const file = await buildExportFile(getTestDb(), media, kind.user.id, now, NO_FEATURE_ROWS);

    const text = JSON.stringify(file);
    for (const value of [
      kind.other.id,
      ...theirDistricts.flatMap((row) => [row.id, row.name]),
      ...theirBookmarks.map((row) => row.officeId),
      ...theirReports.map((row) => row.officeId),
    ]) {
      expect(text).not.toContain(value);
    }
    expect(file.fieldReportsFiled).toHaveLength(1);
    // The office the user follows, and the user the user follows.
    expect(file.follows).toHaveLength(2);
  });

  it('holds the declarations', async () => {
    const now = new FakeClock().now();
    const db = getTestDb();
    const user = await insertUser(db, {}, { now });
    const first = await insertOffice(db);
    const second = await insertOffice(db);
    const third = await insertOffice(db);
    const at = (minutes: number): Date => new Date(now.getTime() - minutes * 60_000);
    const open = await insertDeclaration(db, {
      userId: user.id,
      officeId: first.id,
      public: true,
      createdAt: at(30),
    });
    const ended = await insertDeclaration(db, {
      userId: user.id,
      officeId: second.id,
      createdAt: at(20),
      endedAt: at(10),
    });
    const planState = {
      steps: { check_eligibility: { done: true, done_at: at(5).toISOString() } },
    };
    const hidden = await insertDeclaration(db, {
      userId: user.id,
      officeId: third.id,
      ballotLine: 'party:fixtureparty',
      planState,
      createdAt: at(15),
    });
    // Another user's declaration is never in the file.
    const other = await insertDeclaration(db, { officeId: first.id, public: true });

    const file = await buildExportFile(
      db,
      await getTestBucket('media'),
      user.id,
      now,
      NO_FEATURE_ROWS,
    );

    const expected = [open, ended, hidden]
      .sort((a, b) => (a.id < b.id ? -1 : 1))
      .map((row) => ({
        id: row.id,
        officeId: row.officeId,
        electionId: row.electionId,
        isPublic: row.isPublic,
        ballotLine: row.ballotLine,
        planState: row.planState,
        createdAt: row.createdAt.toISOString(),
        endedAt: row.endedAt?.toISOString() ?? null,
      }));
    expect(file.declarations).toEqual(expected);
    // Ids are made from the creation time, so id order is creation order.
    expect(file.declarations.map((entry) => entry.id)).toEqual([open.id, ended.id, hidden.id]);
    for (const entry of file.declarations) {
      expect(Object.keys(entry).sort()).toEqual([
        'ballotLine',
        'createdAt',
        'electionId',
        'endedAt',
        'id',
        'isPublic',
        'officeId',
        'planState',
      ]);
    }
    expect(file.declarations.find((entry) => entry.id === hidden.id)).toEqual(
      expect.objectContaining({ isPublic: false, ballotLine: 'party:fixtureparty', planState }),
    );
    expect(file.declarations.find((entry) => entry.id === ended.id)?.endedAt).toBe(
      at(10).toISOString(),
    );
    expect(file.declarations.find((entry) => entry.id === open.id)).toEqual(
      expect.objectContaining({ isPublic: true, endedAt: null }),
    );
    expect(JSON.stringify(file)).not.toContain(other.id);
  });

  it('holds the resolved notification settings', async () => {
    const now = new FakeClock().now();
    const db = getTestDb();
    const sparse = await insertUser(
      db,
      { notificationSettings: { like: { push: false } } },
      { now },
    );
    const empty = await insertUser(db, { notificationSettings: {} }, { now });
    const media = await getTestBucket('media');
    const defaults = resolveNotificationSettings({});

    const file = await buildExportFile(db, media, sparse.id, now, NO_FEATURE_ROWS);
    const plain = await buildExportFile(db, media, empty.id, now, NO_FEATURE_ROWS);

    const settings = file.account.notificationSettings;
    expect(settings.items).toHaveLength(21);
    expect(settings.items.map((item) => item.type)).toEqual(
      defaults.items.map((item) => item.type),
    );
    expect(settings.items.find((item) => item.type === 'like')?.push).toBe(false);
    for (const item of settings.items.filter((entry) => entry.type !== 'like')) {
      expect(item, item.type).toEqual(defaults.items.find((entry) => entry.type === item.type));
    }
    expect(settings.messagePreviews).toBe(true);
    expect(plain.account.notificationSettings).toEqual(defaults);
    expect(defaults.items.every((item) => item.push)).toBe(true);
  });
});
