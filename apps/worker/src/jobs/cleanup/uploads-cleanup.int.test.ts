import { markAccountDeleting, people, readReportedProfile, reports, uploads } from '@citizenrun/db';
import type { PostRow, UploadRow } from '@citizenrun/db';
import {
  captureLogs,
  getTestBucket,
  getTestDb,
  getTestObject,
  insertLegalHold,
  insertMediaHashBlock,
  insertModerationFlag,
  insertPost,
  insertPostMedia,
  insertReport,
  insertUpload,
  insertUser,
  listTestKeys,
  noJobs,
  putTestObject,
  resetStorage,
  sha256Hex,
} from '@citizenrun/db/testing';
import { idTime, newId } from '@citizenrun/shared';
import { avatarUploadPrefix, postMediaKeys, postPrefix } from '@citizenrun/shared/storage';
import { FakeClock } from '@citizenrun/shared/testing';
import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { solidJpeg } from '../../lib/media/images.fixtures.ts';
import {
  avatarUpload,
  setAvatarColumns,
  uploadRow,
} from '../../lib/media/testing/avatar-upload.ts';
import type { AvatarFixture } from '../../lib/media/testing/avatar-upload.ts';
import { personPhotoKey } from '../../lib/media/person-photo.ts';
import { personPhotoUpload } from '../../lib/media/testing/person-photo-upload.ts';
import type { PersonPhotoFixture } from '../../lib/media/testing/person-photo-upload.ts';
import { runJob } from '../../testing/job.ts';
import { uploadsCleanup, uploadsCleanupReason } from './uploads-cleanup.ts';

// J-uploads.cleanup, scope `avatar`.

const HOUR_MS = 60 * 60 * 1000;

type Pair = { a: AvatarFixture; b: AvatarFixture };

// Two processed avatars of one user, A older than B, each with its two derivatives and its original.
async function twoAvatars(clock: FakeClock): Promise<Pair> {
  const a = await avatarUpload(clock, await solidJpeg(60, 60), {
    createdAt: new Date(clock.now().getTime() - 2 * HOUR_MS),
  });
  const b = await avatarUpload(clock, await solidJpeg(80, 60), { user: a.user });
  for (const fixture of [a, b]) {
    for (const key of [fixture.keys.large, fixture.keys.small]) {
      await putTestObject('media', key, await solidJpeg(40, 40), 'image/jpeg');
    }
  }
  return { a, b };
}

function payloadOf(fixture: AvatarFixture): {
  scope: 'avatar';
  userId: string;
  uploadId: string;
} {
  return { scope: 'avatar', userId: fixture.user.id, uploadId: fixture.upload.id };
}

async function keysOf(fixture: AvatarFixture): Promise<string[]> {
  return listTestKeys('media', avatarUploadPrefix(fixture.user.id, fixture.upload.id));
}

function events(event: string): Record<string, unknown>[] {
  return captureLogs()
    .lines.filter((line) => line.parsed.event === event)
    .map((line) => line.parsed);
}

beforeEach(async () => {
  await resetStorage();
});

describe('J-uploads.cleanup', () => {
  it('deletes an old avatar’s objects and original', async () => {
    const clock = new FakeClock();
    const { a, b } = await twoAvatars(clock);
    await setAvatarColumns(a.user.id, { avatarKey: b.keys.small });

    const result = await runJob(uploadsCleanup, payloadOf(a), { clock });

    expect(result.outcome).toBe('completed');
    expect(await keysOf(a)).toEqual([]);
    expect(await getTestObject('media', a.upload.key)).toBeNull();
    expect((await uploadRow(a.upload.id)).objectDeletedAt?.getTime()).toBe(clock.now().getTime());
    expect(await keysOf(b)).toEqual([b.keys.large, b.keys.small].sort());
    expect(await getTestObject('media', b.upload.key)).not.toBeNull();
    expect((await uploadRow(b.upload.id)).objectDeletedAt).toBeNull();
    expect(events('uploads.cleanup.done')).toEqual([
      expect.objectContaining({ scope: 'avatar', objects: 3 }),
    ]);
  });

  it('a stale job for an avatar that is current again deletes nothing', async () => {
    const clock = new FakeClock();
    const { b } = await twoAvatars(clock);
    await setAvatarColumns(b.user.id, { avatarKey: b.keys.small });

    const result = await runJob(uploadsCleanup, payloadOf(b), { clock });

    expect(result.outcome).toBe('completed');
    expect(await keysOf(b)).toEqual([b.keys.large, b.keys.small].sort());
    expect(await getTestObject('media', b.upload.key)).not.toBeNull();
    expect((await uploadRow(b.upload.id)).objectDeletedAt).toBeNull();
    expect(events('uploads.cleanup.in_use')).toEqual([
      expect.objectContaining({ scope: 'avatar' }),
    ]);
    expect(events('uploads.cleanup.done')).toEqual([]);
  });

  it('keeps a pending avatar', async () => {
    const clock = new FakeClock();
    const { a, b } = await twoAvatars(clock);
    await setAvatarColumns(a.user.id, { avatarKey: a.keys.small, avatarPendingKey: b.keys.small });

    const result = await runJob(uploadsCleanup, payloadOf(b), { clock });

    expect(result.outcome).toBe('completed');
    expect(await keysOf(b)).toEqual([b.keys.large, b.keys.small].sort());
    expect(await getTestObject('media', b.upload.key)).not.toBeNull();
    expect((await uploadRow(b.upload.id)).objectDeletedAt).toBeNull();
  });

  it('deletes the objects of an account being deleted, pending or not', async () => {
    const clock = new FakeClock();
    const { a, b } = await twoAvatars(clock);
    await setAvatarColumns(a.user.id, { avatarKey: a.keys.small, avatarPendingKey: b.keys.small });
    await getTestDb().transaction((tx) => markAccountDeleting(tx, a.user.id, noJobs));

    const result = await runJob(uploadsCleanup, payloadOf(b), { clock });

    expect(result.outcome).toBe('completed');
    expect(await keysOf(b)).toEqual([]);
    expect(await getTestObject('media', b.upload.key)).toBeNull();
    expect((await uploadRow(b.upload.id)).objectDeletedAt?.getTime()).toBe(clock.now().getTime());
  });

  it('is idempotent', async () => {
    const clock = new FakeClock();
    const { a, b } = await twoAvatars(clock);
    await setAvatarColumns(a.user.id, { avatarKey: b.keys.small });

    const first = await runJob(uploadsCleanup, payloadOf(a), { clock });
    const deletedAt = (await uploadRow(a.upload.id)).objectDeletedAt?.getTime();
    clock.advance(HOUR_MS);
    captureLogs().clear();
    const second = await runJob(uploadsCleanup, payloadOf(a), { clock });

    expect([first.outcome, second.outcome]).toEqual(['completed', 'completed']);
    expect(events('uploads.cleanup.done')).toEqual([
      expect.objectContaining({ scope: 'avatar', objects: 0 }),
    ]);
    expect(await keysOf(a)).toEqual([]);
    expect((await uploadRow(a.upload.id)).objectDeletedAt?.getTime()).toBe(deletedAt);
    expect(await keysOf(b)).toHaveLength(2);
  });

  it('touches nothing of another user’s upload', async () => {
    const clock = new FakeClock();
    const { a } = await twoAvatars(clock);
    const payload = { ...payloadOf(a), userId: '0195d2c4-7a10-7c3e-9a51-2f4c8b6d1e07' };

    const result = await runJob(uploadsCleanup, payload, { clock });

    expect(result.outcome).toBe('completed');
    // That user's prefix is empty and the upload is not theirs.
    expect(await keysOf(a)).toHaveLength(2);
    expect((await uploadRow(a.upload.id)).objectDeletedAt).toBeNull();
  });

  it('retries a bucket outage', async () => {
    const clock = new FakeClock();
    const { a, b } = await twoAvatars(clock);
    await setAvatarColumns(a.user.id, { avatarKey: b.keys.small });
    const media = await getTestBucket('media');

    const result = await runJob(uploadsCleanup, payloadOf(a), {
      clock,
      media: { client: media.client, bucket: `${media.bucket}_gone` },
    });

    expect(result.outcome).toBe('failed');
    expect(await keysOf(a)).toHaveLength(2);
    expect((await uploadRow(a.upload.id)).objectDeletedAt).toBeNull();
  });
});

// J-uploads.cleanup, scopes `post` and `upload`.

type PostFixture = {
  post: PostRow;
  uploads: UploadRow[];
  mediaIds: string[];
  /** Every object written: the derivatives under the post's prefix and the originals. */
  derivativeKeys: string[];
};

/**
 * A post of `status` with two photos, each with its upload's original under `incoming/` and two
 * derivatives under the post's prefix. `sha256` is the first medium's derivative hash.
 */
async function postWithPhotos(
  status: 'processing' | 'held' | 'live' | 'removed' | 'failed',
  options: { sha256?: string } = {},
): Promise<PostFixture> {
  const db = getTestDb();
  const author = await insertUser(db);
  const post = await insertPost(db, { authorId: author.id, status });
  const uploads: UploadRow[] = [];
  const mediaIds: string[] = [];
  const derivativeKeys: string[] = [];
  for (let position = 0; position < 2; position += 1) {
    const upload = await insertUpload(db, { userId: author.id, purpose: 'post', kind: 'photo' });
    await putTestObject('media', upload.key, await solidJpeg(30, 20), 'image/jpeg');
    const mediaId = newId();
    const keys = postMediaKeys(post.id, mediaId, 'image');
    await insertPostMedia(db, {
      id: mediaId,
      postId: post.id,
      uploadId: upload.id,
      position,
      objectKey: keys.object,
      thumbKey: keys.thumb,
      posterKey: keys.poster,
      sha256:
        position === 0 ? (options.sha256 ?? sha256Hex(`fixture-derivative-${mediaId}`)) : null,
      originalSha256: sha256Hex(`fixture-original-${mediaId}`),
    });
    for (const key of [keys.object, keys.thumb]) {
      await putTestObject('media', key, await solidJpeg(20, 20), 'image/jpeg');
      derivativeKeys.push(key);
    }
    uploads.push(upload);
    mediaIds.push(mediaId);
  }
  return { post, uploads, mediaIds, derivativeKeys: derivativeKeys.sort() };
}

function postPayload(fixture: PostFixture): {
  scope: 'post';
  postId: string;
  uploadIds: string[];
} {
  return { scope: 'post', postId: fixture.post.id, uploadIds: fixture.uploads.map((u) => u.id) };
}

async function expectKept(fixture: PostFixture): Promise<void> {
  expect(await listTestKeys('media', postPrefix(fixture.post.id))).toEqual(fixture.derivativeKeys);
  for (const upload of fixture.uploads) {
    expect(await getTestObject('media', upload.key)).not.toBeNull();
    expect((await uploadRow(upload.id)).objectDeletedAt).toBeNull();
  }
}

async function expectDeleted(fixture: PostFixture, clock: FakeClock): Promise<void> {
  expect(await listTestKeys('media', postPrefix(fixture.post.id))).toEqual([]);
  for (const upload of fixture.uploads) {
    expect(await getTestObject('media', upload.key)).toBeNull();
    expect((await uploadRow(upload.id)).objectDeletedAt?.getTime()).toBe(clock.now().getTime());
  }
}

describe('J-uploads.cleanup and a reported photo', () => {
  type Said = Parameters<typeof insertReport>[1];

  const TEXTS = {
    name: 'Fixture Name',
    handle: 'fixture_handle',
    bio: 'Fixture bio',
    link: 'https://fixture.example/',
  };

  const copyOf = (fixture: AvatarFixture) => ({ ...TEXTS, avatar_key: fixture.keys.small });

  async function reported(fixture: AvatarFixture, said: Said = {}): Promise<string> {
    const { id } = await insertReport(getTestDb(), {
      targetType: 'user',
      targetId: fixture.user.id,
      context: copyOf(fixture),
      ...said,
    });
    return id;
  }

  async function decideReport(id: string, clock: FakeClock): Promise<void> {
    await getTestDb()
      .update(reports)
      .set({ status: 'dismissed', decidedAt: clock.now() })
      .where(eq(reports.id, id));
  }

  /** A replaced photo of somebody who shows another one now. */
  async function replaced(clock: FakeClock): Promise<Pair> {
    const pair = await twoAvatars(clock);
    await setAvatarColumns(pair.a.user.id, { avatarKey: pair.b.keys.small });
    return pair;
  }

  const clean = async (fixture: AvatarFixture, clock: FakeClock): Promise<void> => {
    expect((await runJob(uploadsCleanup, payloadOf(fixture), { clock })).outcome).toBe('completed');
  };

  it('stays while one of two reports that name it is open, and goes from both copies then', async () => {
    const clock = new FakeClock();
    const { a, b } = await replaced(clock);
    const first = await reported(a);
    const second = await reported(a);
    await decideReport(first, clock);
    const before = await keysOf(a);

    captureLogs().clear();
    await clean(a, clock);
    expect(await keysOf(a)).toEqual(before);
    expect(events('uploads.cleanup.held')).toEqual([expect.objectContaining({ scope: 'avatar' })]);
    const logged = JSON.stringify(captureLogs().lines.map((line) => line.parsed));
    for (const text of Object.values(copyOf(a))) {
      expect(logged).not.toContain(text);
    }

    await decideReport(second, clock);
    await clean(a, clock);
    expect(await keysOf(a)).toEqual([]);
    expect(await keysOf(b)).toHaveLength(2);
    for (const id of [first, second]) {
      expect(await readReportedProfile(getTestDb(), id)).toEqual(TEXTS);
    }
  });

  it('another photo of the reported person goes as ever', async () => {
    const clock = new FakeClock();
    const { a, b } = await twoAvatars(clock);
    await setAvatarColumns(a.user.id, { avatarKey: null });
    const id = await reported(a);

    await clean(b, clock);

    expect(await keysOf(b)).toEqual([]);
    expect(await keysOf(a)).toHaveLength(2);
    expect(await readReportedProfile(getTestDb(), id)).toEqual(copyOf(a));
  });

  it('stays for the open report when the account is being deleted', async () => {
    const clock = new FakeClock();
    const { a } = await replaced(clock);
    await reported(a);
    await getTestDb().transaction((tx) => markAccountDeleting(tx, a.user.id, noJobs));

    await clean(a, clock);

    expect(await keysOf(a)).toHaveLength(2);
  });

  it('goes at once when it was removed as an intimate image, whatever is open', async () => {
    const clock = new FakeClock();
    const { a } = await replaced(clock);
    const id = await reported(a);
    const sha256 = sha256Hex('a removed photo');
    await getTestDb().update(uploads).set({ sha256 }).where(eq(uploads.id, a.upload.id));
    await insertMediaHashBlock(getTestDb(), { sha256 });

    await clean(a, clock);

    expect(await keysOf(a)).toEqual([]);
    expect(await listTestKeys('media', 'trash/')).toEqual([]);
    expect(await readReportedProfile(getTestDb(), id)).not.toHaveProperty('avatar_key');
  });

  it.each([
    ['stays when an earlier photo was the one removed', -1, 2],
    ['goes when the removal came after it was put up', 1, 0],
  ])('without an upload row: %s', async (_what, hours, left) => {
    const clock = new FakeClock();
    const { a } = await replaced(clock);
    await reported(a, { reason: 'child_safety' });
    await insertModerationFlag(getTestDb(), {
      targetType: 'user',
      targetId: a.user.id,
      field: 'avatar',
      source: 'reports',
      label: 'intimate_image',
      resolution: 'removed',
      resolvedAt: new Date(idTime(a.upload.id) + hours * 3_600_000),
    });
    // Its row is swept a week after the upload, and its hash with it.
    await getTestDb().delete(uploads).where(eq(uploads.id, a.upload.id));

    await clean(a, clock);

    expect(await keysOf(a)).toHaveLength(left);
    expect(await listTestKeys('media', 'trash/')).toEqual([]);
  });

  it('stays when it was another photo that was removed as an intimate image', async () => {
    const clock = new FakeClock();
    const { a } = await replaced(clock);
    await reported(a);
    await getTestDb()
      .update(uploads)
      .set({ sha256: sha256Hex('a photo nobody removed') })
      .where(eq(uploads.id, a.upload.id));
    await insertModerationFlag(getTestDb(), {
      targetType: 'user',
      targetId: a.user.id,
      field: 'avatar',
      source: 'reports',
      label: 'intimate_image',
      resolution: 'removed',
    });

    await clean(a, clock);

    expect(await keysOf(a)).toHaveLength(2);
  });

  it.each([
    ['intimate_image', 'actioned', 0],
    ['child_safety', 'actioned', 0],
    ['child_safety', 'dismissed', 3],
    ['spam', 'actioned', 3],
  ])(
    'after a report of %s that was %s leaves %i objects in the trash',
    async (reason, status, left) => {
      const clock = new FakeClock();
      const { a } = await replaced(clock);
      await reported(a, { reason, status });

      await clean(a, clock);

      expect(await keysOf(a)).toEqual([]);
      expect(await listTestKeys('media', 'trash/')).toHaveLength(left);
    },
  );
});

describe('J-uploads.cleanup for posts and uploads', () => {
  it('a post deleted by its author loses its derivatives and originals', async () => {
    const clock = new FakeClock();
    const fixture = await postWithPhotos('live');
    const payload = postPayload(fixture);
    await getTestDb().execute(sql`delete from posts where id = ${fixture.post.id}::uuid`);

    const result = await runJob(uploadsCleanup, payload, { clock });

    expect(result.outcome).toBe('completed');
    await expectDeleted(fixture, clock);
    expect(events('uploads.cleanup.done')).toEqual([
      expect.objectContaining({ scope: 'post', deleted: 6 }),
    ]);
  });

  it('a failed post loses them', async () => {
    const clock = new FakeClock();
    const fixture = await postWithPhotos('failed');

    expect((await runJob(uploadsCleanup, postPayload(fixture), { clock })).outcome).toBe(
      'completed',
    );

    await expectDeleted(fixture, clock);
  });

  it('a live post keeps them', async () => {
    const clock = new FakeClock();
    for (const status of ['live', 'processing', 'held'] as const) {
      const fixture = await postWithPhotos(status);
      expect((await runJob(uploadsCleanup, postPayload(fixture), { clock })).outcome).toBe(
        'completed',
      );
      await expectKept(fixture);
    }
    expect(events('uploads.cleanup.done')).toEqual([]);
  });

  it('a post removed for intimate_image, whose hashes are block-listed, loses its objects at once', async () => {
    const clock = new FakeClock();
    const listed = sha256Hex('fixture-listed-derivative');
    await insertMediaHashBlock(getTestDb(), { sha256: listed });
    const fixture = await postWithPhotos('removed', { sha256: listed });

    expect((await runJob(uploadsCleanup, postPayload(fixture), { clock })).outcome).toBe(
      'completed',
    );

    await expectDeleted(fixture, clock);
  });

  it('a post removed for another reason keeps them', async () => {
    const clock = new FakeClock();
    await insertMediaHashBlock(getTestDb());
    const fixture = await postWithPhotos('removed');

    expect((await runJob(uploadsCleanup, postPayload(fixture), { clock })).outcome).toBe(
      'completed',
    );

    await expectKept(fixture);
  });

  it('an upload of a held post is kept and of a live post deleted', async () => {
    const clock = new FakeClock();
    const held = await postWithPhotos('held');
    const [heldUpload] = held.uploads;
    const live = await postWithPhotos('live');
    const [liveUpload] = live.uploads;
    if (heldUpload === undefined || liveUpload === undefined) {
      throw new Error('fixture uploads missing');
    }

    await runJob(uploadsCleanup, { scope: 'upload', uploadId: heldUpload.id }, { clock });
    await runJob(uploadsCleanup, { scope: 'upload', uploadId: liveUpload.id }, { clock });

    expect(await getTestObject('media', heldUpload.key)).not.toBeNull();
    expect((await uploadRow(heldUpload.id)).objectDeletedAt).toBeNull();
    expect(await getTestObject('media', liveUpload.key)).toBeNull();
    expect((await uploadRow(liveUpload.id)).objectDeletedAt?.getTime()).toBe(clock.now().getTime());
    // The scope touches the original only, never the derivatives.
    expect(await listTestKeys('media', postPrefix(live.post.id))).toEqual(live.derivativeKeys);
    expect(events('uploads.cleanup.done')).toEqual([
      expect.objectContaining({ scope: 'upload', deleted: 1 }),
    ]);
  });

  it('an object under an active legal hold is kept', async () => {
    const clock = new FakeClock();
    // Scope `post`: a hold on one medium of a failed post keeps the whole post.
    const failed = await postWithPhotos('failed');
    await insertLegalHold(getTestDb(), {
      targetType: 'post_media',
      targetId: failed.mediaIds[0] ?? '',
    });
    await runJob(uploadsCleanup, postPayload(failed), { clock });
    await expectKept(failed);

    // A hold on the post itself.
    const removed = await postWithPhotos('failed');
    await insertLegalHold(getTestDb(), { targetType: 'post', targetId: removed.post.id });
    await runJob(uploadsCleanup, postPayload(removed), { clock });
    await expectKept(removed);

    // Scope `upload`: a hold on the owner's content.
    const live = await postWithPhotos('live');
    const [upload] = live.uploads;
    if (upload === undefined) {
      throw new Error('fixture upload missing');
    }
    await insertLegalHold(getTestDb(), { targetType: 'user', targetId: upload.userId });
    await runJob(uploadsCleanup, { scope: 'upload', uploadId: upload.id }, { clock });
    expect(await getTestObject('media', upload.key)).not.toBeNull();
    expect((await uploadRow(upload.id)).objectDeletedAt).toBeNull();

    // A destroyed hold no longer keeps anything.
    const released = await postWithPhotos('failed');
    await insertLegalHold(getTestDb(), {
      targetType: 'post',
      targetId: released.post.id,
      status: 'destroyed',
    });
    await runJob(uploadsCleanup, postPayload(released), { clock });
    await expectDeleted(released, clock);
  });

  it('a missing object is success', async () => {
    const clock = new FakeClock();
    const fixture = await postWithPhotos('failed');
    await resetStorage();

    const post = await runJob(uploadsCleanup, postPayload(fixture), { clock });
    const upload = await runJob(uploadsCleanup, { scope: 'upload', uploadId: newId() }, { clock });

    expect([post.outcome, upload.outcome]).toEqual(['completed', 'completed']);
    for (const row of fixture.uploads) {
      expect((await uploadRow(row.id)).objectDeletedAt).not.toBeNull();
    }
  });

  it('is idempotent for a post', async () => {
    const clock = new FakeClock();
    const fixture = await postWithPhotos('failed');

    await runJob(uploadsCleanup, postPayload(fixture), { clock });
    const deletedAt = (await uploadRow(fixture.uploads[0]?.id ?? '')).objectDeletedAt?.getTime();
    clock.advance(HOUR_MS);
    captureLogs().clear();
    const second = await runJob(uploadsCleanup, postPayload(fixture), { clock });

    expect(second.outcome).toBe('completed');
    expect(events('uploads.cleanup.done')).toEqual([
      expect.objectContaining({ scope: 'post', deleted: 0 }),
    ]);
    expect((await uploadRow(fixture.uploads[0]?.id ?? '')).objectDeletedAt?.getTime()).toBe(
      deletedAt,
    );
  });

  it("a released avatar's original is deleted, and one still pending is kept", async () => {
    const clock = new FakeClock();
    const { a, b } = await twoAvatars(clock);
    // A was released: the release made it current and cleared the pending key. B is held.
    await setAvatarColumns(a.user.id, { avatarKey: a.keys.small, avatarPendingKey: null });

    const released = await runJob(
      uploadsCleanup,
      { scope: 'upload', uploadId: a.upload.id },
      { clock },
    );
    expect(released.outcome).toBe('completed');
    expect(await getTestObject('media', a.upload.key)).toBeNull();
    expect((await uploadRow(a.upload.id)).objectDeletedAt?.getTime()).toBe(clock.now().getTime());
    // The scope touches the original only: the current avatar's renditions stay.
    expect(await keysOf(a)).toEqual([a.keys.large, a.keys.small].sort());

    await setAvatarColumns(a.user.id, { avatarPendingKey: b.keys.small });
    captureLogs().clear();
    const pending = await runJob(
      uploadsCleanup,
      { scope: 'upload', uploadId: b.upload.id },
      { clock },
    );
    expect(pending.outcome).toBe('completed');
    expect(await getTestObject('media', b.upload.key)).not.toBeNull();
    expect((await uploadRow(b.upload.id)).objectDeletedAt).toBeNull();
    expect(await keysOf(b)).toEqual([b.keys.large, b.keys.small].sort());
    expect(events('uploads.cleanup.in_use')).toEqual([
      expect.objectContaining({ scope: 'upload' }),
    ]);
    expect(events('uploads.cleanup.done')).toEqual([]);
  });

  it('a pending avatar original is kept on a repeated job', async () => {
    const clock = new FakeClock();
    const { a, b } = await twoAvatars(clock);
    await setAvatarColumns(a.user.id, { avatarKey: a.keys.small, avatarPendingKey: b.keys.small });
    const payload = { scope: 'upload', uploadId: b.upload.id } as const;

    const first = await runJob(uploadsCleanup, payload, { clock });
    clock.advance(HOUR_MS);
    const second = await runJob(uploadsCleanup, payload, { clock });

    expect([first.outcome, second.outcome]).toEqual(['completed', 'completed']);
    expect(await getTestObject('media', b.upload.key)).not.toBeNull();
    expect((await uploadRow(b.upload.id)).objectDeletedAt).toBeNull();
    expect(await keysOf(b)).toEqual([b.keys.large, b.keys.small].sort());
    expect(events('uploads.cleanup.in_use')).toHaveLength(2);
    expect(events('uploads.cleanup.done')).toEqual([]);
  });

  it('retries a bucket outage for a post', async () => {
    const clock = new FakeClock();
    const fixture = await postWithPhotos('failed');
    const media = await getTestBucket('media');

    const result = await runJob(uploadsCleanup, postPayload(fixture), {
      clock,
      media: { client: media.client, bucket: `${media.bucket}_gone` },
    });

    expect(result.outcome).toBe('failed');
    await expectKept(fixture);
  });
});

// Scope `person_photo`: one upload's objects under `people/<person id>/<upload id>/` and its
// original.
describe('J-uploads.cleanup for person photos', () => {
  // Two processed photos of one person, A older than B, each with its output and its original; the
  // person's photo is B and nothing is pending.
  async function twoPhotos(
    clock: FakeClock,
  ): Promise<{ a: PersonPhotoFixture; b: PersonPhotoFixture }> {
    const a = await personPhotoUpload(clock, await solidJpeg(60, 60), {
      createdAt: new Date(clock.now().getTime() - 2 * HOUR_MS),
    });
    const b = await personPhotoUpload(clock, await solidJpeg(80, 60), {
      uploader: a.uploader,
      existing: a.person,
    });
    for (const fixture of [a, b]) {
      await putTestObject('media', fixture.key, await solidJpeg(40, 40), 'image/jpeg');
    }
    await getTestDb()
      .update(people)
      .set({ photoKey: b.key, photoPendingKey: null })
      .where(eq(people.id, a.person.id));
    return { a, b };
  }

  function cleanup(fixture: PersonPhotoFixture, clock: FakeClock) {
    return runJob(
      uploadsCleanup,
      { scope: 'person_photo', personId: fixture.person.id, uploadId: fixture.upload.id },
      { clock },
    );
  }

  it("an old person photo's objects and original are deleted", async () => {
    const clock = new FakeClock();
    const { a, b } = await twoPhotos(clock);

    expect((await cleanup(a, clock)).outcome).toBe('completed');

    expect(await getTestObject('media', a.key)).toBeNull();
    expect(await getTestObject('media', a.upload.key)).toBeNull();
    expect((await uploadRow(a.upload.id)).objectDeletedAt?.getTime()).toBe(clock.now().getTime());
    // B is the current photo.
    expect(await getTestObject('media', b.key)).not.toBeNull();
    expect(await getTestObject('media', b.upload.key)).not.toBeNull();
    expect((await cleanup(a, clock)).outcome).toBe('completed');
  });

  it('the current and the pending photo are never deleted', async () => {
    const clock = new FakeClock();
    const { a, b } = await twoPhotos(clock);
    expect((await cleanup(b, clock)).outcome).toBe('completed');
    expect(await getTestObject('media', b.key)).not.toBeNull();
    expect((await uploadRow(b.upload.id)).objectDeletedAt).toBeNull();

    await getTestDb()
      .update(people)
      .set({ photoPendingKey: personPhotoKey(a.person.id, a.upload.id) })
      .where(eq(people.id, a.person.id));
    expect((await cleanup(a, clock)).outcome).toBe('completed');
    expect(await getTestObject('media', a.key)).not.toBeNull();
    expect(await getTestObject('media', a.upload.key)).not.toBeNull();
  });

  it("an active legal hold on the uploader's content keeps them", async () => {
    const clock = new FakeClock();
    const { a } = await twoPhotos(clock);
    await insertLegalHold(getTestDb(), {
      targetType: 'user',
      targetId: a.uploader.id,
      userId: a.uploader.id,
    });

    expect((await cleanup(a, clock)).outcome).toBe('completed');

    expect(await getTestObject('media', a.key)).not.toBeNull();
    expect(await getTestObject('media', a.upload.key)).not.toBeNull();
  });
});

// OPS-media-trash: which deletes pass through the media trash (cleanup) and which leave nothing
// there (restricted: an intimate-image removal or a block-listed original; D-491, D-757).
describe('J-uploads.cleanup and the media trash', () => {
  function trashed(key: string, clock: FakeClock): string {
    return `trash/${clock.now().toISOString().slice(0, 10)}/${key}`;
  }

  function reasons(): unknown[] {
    return events('media.deleted').map((line) => line.reason);
  }

  async function blockListed(name: string): Promise<string> {
    const sha256 = sha256Hex(name);
    await insertMediaHashBlock(getTestDb(), { sha256 });
    return sha256;
  }

  beforeEach(() => {
    captureLogs().clear();
  });

  it('a post deleted by its author moves its media to the trash', async () => {
    const clock = new FakeClock();
    const fixture = await postWithPhotos('live');
    const payload = postPayload(fixture);
    await getTestDb().execute(sql`delete from posts where id = ${fixture.post.id}::uuid`);

    expect((await runJob(uploadsCleanup, payload, { clock })).outcome).toBe('completed');

    await expectDeleted(fixture, clock);
    expect(await listTestKeys('media', trashed(postPrefix(fixture.post.id), clock))).toEqual(
      fixture.derivativeKeys.map((key) => trashed(key, clock)),
    );
    for (const upload of fixture.uploads) {
      expect(await getTestObject('media', trashed(upload.key, clock))).not.toBeNull();
    }
    expect(reasons()).toEqual(['cleanup']);
  });

  it('a failed post moves its media to the trash', async () => {
    const clock = new FakeClock();
    const fixture = await postWithPhotos('failed');

    expect((await runJob(uploadsCleanup, postPayload(fixture), { clock })).outcome).toBe(
      'completed',
    );

    await expectDeleted(fixture, clock);
    expect(await listTestKeys('media', 'trash/')).toEqual(
      [...fixture.derivativeKeys, ...fixture.uploads.map((upload) => upload.key)]
        .map((key) => trashed(key, clock))
        .sort(),
    );
    expect(reasons()).toEqual(['cleanup']);
  });

  it('an intimate-image removal leaves nothing in the trash', async () => {
    const clock = new FakeClock();
    const fixture = await postWithPhotos('removed');
    const listed = await blockListed('fixture-listed-original');
    await getTestDb().execute(
      sql`update post_media set original_sha256 = ${listed}
          where id = ${fixture.mediaIds[0] ?? ''}::uuid`,
    );

    expect((await runJob(uploadsCleanup, postPayload(fixture), { clock })).outcome).toBe(
      'completed',
    );

    await expectDeleted(fixture, clock);
    expect(await listTestKeys('media', 'trash/')).toEqual([]);
    expect(reasons()).toEqual(['restricted']);
  });

  it('a failed post with a block-listed original leaves nothing in the trash', async () => {
    const clock = new FakeClock();
    const fixture = await postWithPhotos('failed');
    const [refused] = fixture.uploads;
    if (refused === undefined) {
      throw new Error('fixture upload missing');
    }
    // A refused medium has no media-row hash yet; its upload's hash is the block-listed one.
    await getTestDb().execute(
      sql`update post_media set sha256 = null, original_sha256 = null
          where post_id = ${fixture.post.id}::uuid`,
    );
    const listed = await blockListed('fixture-listed-upload');
    await getTestDb().execute(
      sql`update uploads set sha256 = ${listed} where id = ${refused.id}::uuid`,
    );
    expect(await getTestObject('media', refused.key)).not.toBeNull();

    expect((await runJob(uploadsCleanup, postPayload(fixture), { clock })).outcome).toBe(
      'completed',
    );

    await expectDeleted(fixture, clock);
    expect(await listTestKeys('media', 'trash/')).toEqual([]);
    expect(reasons()).toEqual(['restricted']);
  });

  it('a file thrown away in a chat before it was sent leaves nothing in the trash', async () => {
    const clock = new FakeClock();
    const file = async (purpose: 'chat' | 'post'): Promise<string> => {
      const upload = await insertUpload(getTestDb(), { purpose, discardedAt: clock.now() });
      await putTestObject('media', upload.key, new Uint8Array([1, 2, 3]), 'image/jpeg');
      const payload = { scope: 'upload', uploadId: upload.id } as const;
      expect((await runJob(uploadsCleanup, payload, { clock })).outcome).toBe('completed');
      expect(await getTestObject('media', upload.key)).toBeNull();
      return upload.key;
    };
    await file('chat');
    expect(await listTestKeys('media', '')).toEqual([]);
    const posted = await file('post');
    expect(await listTestKeys('media', '')).toEqual([trashed(posted, clock)]);
  });

  it('a replaced avatar moves to the trash', async () => {
    const clock = new FakeClock();
    const { a, b } = await twoAvatars(clock);
    await setAvatarColumns(a.user.id, { avatarKey: b.keys.small });

    expect((await runJob(uploadsCleanup, payloadOf(a), { clock })).outcome).toBe('completed');

    expect(await keysOf(a)).toEqual([]);
    expect(await getTestObject('media', a.upload.key)).toBeNull();
    expect(await listTestKeys('media', 'trash/')).toEqual(
      [a.keys.large, a.keys.small, a.upload.key].map((key) => trashed(key, clock)).sort(),
    );
    expect(await keysOf(b)).toEqual([b.keys.large, b.keys.small].sort());
    expect(await getTestObject('media', b.upload.key)).not.toBeNull();
    expect(reasons()).toEqual(['cleanup']);
  });

  it('an avatar removed as an intimate image leaves nothing in the trash', async () => {
    const clock = new FakeClock();
    const { a, b } = await twoAvatars(clock);
    await setAvatarColumns(a.user.id, { avatarKey: b.keys.small });
    await insertModerationFlag(getTestDb(), {
      targetType: 'user',
      targetId: a.user.id,
      field: 'avatar',
      source: 'image',
      label: 'intimate_image',
      resolution: 'removed',
    });

    expect((await runJob(uploadsCleanup, payloadOf(a), { clock })).outcome).toBe('completed');

    expect(await keysOf(a)).toEqual([]);
    expect(await getTestObject('media', a.upload.key)).toBeNull();
    expect(await listTestKeys('media', 'trash/')).toEqual([]);
    expect(reasons()).toEqual(['restricted']);
  });

  it('an avatar flag that was released or is not an intimate image still uses the trash', async () => {
    const clock = new FakeClock();
    const { a, b } = await twoAvatars(clock);
    await setAvatarColumns(a.user.id, { avatarKey: b.keys.small });
    await insertModerationFlag(getTestDb(), {
      targetType: 'user',
      targetId: a.user.id,
      field: 'avatar',
      source: 'image',
      label: 'intimate_image',
      resolution: 'released',
    });
    await insertModerationFlag(getTestDb(), {
      targetType: 'user',
      targetId: a.user.id,
      field: 'avatar',
      source: 'image',
      label: 'nudity',
      resolution: 'removed',
    });

    expect((await runJob(uploadsCleanup, payloadOf(a), { clock })).outcome).toBe('completed');

    expect(await listTestKeys('media', 'trash/')).toHaveLength(3);
    expect(reasons()).toEqual(['cleanup']);
  });

  it('a released kept original moves to the trash', async () => {
    const clock = new FakeClock();
    const live = await postWithPhotos('live');
    const [upload] = live.uploads;
    if (upload === undefined) {
      throw new Error('fixture upload missing');
    }

    await runJob(uploadsCleanup, { scope: 'upload', uploadId: upload.id }, { clock });

    expect(await getTestObject('media', upload.key)).toBeNull();
    expect(await listTestKeys('media', 'trash/')).toEqual([trashed(upload.key, clock)]);
    expect(reasons()).toEqual(['cleanup']);
  });

  it('uploadsCleanupReason covers every scope', () => {
    const scopes = ['post', 'avatar', 'person_photo', 'upload'] as const;
    const restricted: string[] = [];
    for (const scope of scopes) {
      for (const postBlocklisted of [false, true]) {
        for (const avatarIntimateRemoved of [false, true]) {
          const reason = uploadsCleanupReason(scope, { postBlocklisted, avatarIntimateRemoved });
          expect(['cleanup', 'restricted']).toContain(reason);
          if (reason === 'restricted') {
            restricted.push(`${scope}:${String(postBlocklisted)}:${String(avatarIntimateRemoved)}`);
          }
        }
      }
    }
    expect(restricted).toEqual([
      'post:true:false',
      'post:true:true',
      'avatar:false:true',
      'avatar:true:true',
    ]);
  });
});
