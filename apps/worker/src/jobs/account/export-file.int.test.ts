import {
  bookmarks,
  districts,
  fieldReports,
  issues,
  offices,
  userDistricts,
  users,
} from '@citizenrun/db';
import {
  getTestBucket,
  getTestDb,
  insertConsent,
  insertDeclaration,
  insertFeedHide,
  insertOffice,
  insertUser,
  insertUserAffinity,
  resetStorage,
} from '@citizenrun/db/testing';
import { ExportFileSchema, resolveNotificationSettings } from '@citizenrun/shared';
import { loadKeyRing } from '@citizenrun/shared/crypto';
import type { KeyRing } from '@citizenrun/shared/crypto';
import { mediaUrl } from '@citizenrun/shared/storage';
import { FakeClock, marker } from '@citizenrun/shared/testing';
import { asc, eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { testWorkerEnv } from '../../testing/env.ts';
import { insertEveryKind } from '../../testing/every-kind.ts';
import { buildExportFile } from './export-file.ts';
import type { FeatureSections } from './export-file.ts';

// The feature's sections, which J-account.export reads; these cases read the launch tables only.
const NO_FEATURE_ROWS: FeatureSections = {
  recordReportsFiled: [],
  repliesWritten: [],
  conversations: [],
  rooms: [],
  roomMessages: [],
};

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

    const file = await buildExportFile(getTestDb(), media, kind.user.id, now, NO_FEATURE_ROWS);

    expect(file.signInMethods).toEqual([
      { provider: 'email', email: kind.user.email, createdAt: user.createdAt.toISOString() },
      { provider: 'apple', email: kind.user.email, createdAt: now.toISOString() },
      { provider: 'google', email: kind.user.email, createdAt: now.toISOString() },
    ]);
    const text = JSON.stringify(file.signInMethods);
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
