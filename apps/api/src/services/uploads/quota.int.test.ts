import { uploads } from '@citizenrun/db';
import { idAt, insertUser, makeUpload } from '@citizenrun/db/testing';
import type { NewUploadRow } from '@citizenrun/db';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { checkUploadQuota } from './quota.ts';

// L-upload-policy's daily quotas (R-028), counted from the uploads rows of the last 24 hours.
const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const GIB = 1_073_741_824;

let testApp: TestApp;
let now: Date;

beforeEach(async () => {
  testApp = await createTestApp();
  now = testApp.deps.clock.now();
});

function ago(ms: number): Date {
  return new Date(now.getTime() - ms);
}

/** A user whose account is `ageMs` old at the test's now. */
async function viewerAged(ageMs: number): Promise<{ userId: string; createdAt: Date }> {
  const createdAt = ago(ageMs);
  const user = await insertUser(testApp.deps.db, { createdAt, onboardedAt: createdAt });
  return { userId: user.id, createdAt };
}

/** `count` upload rows of the user, the first at `first` and one a minute after it. */
async function rows(
  userId: string,
  first: Date,
  count: number,
  overrides: Partial<NewUploadRow> = {},
): Promise<void> {
  const values = Array.from({ length: count }, (_, index) => {
    const createdAt = new Date(first.getTime() + index * MINUTE_MS);
    return makeUpload({ userId, createdAt, id: idAt(createdAt), purpose: 'post', ...overrides });
  });
  await testApp.deps.db.insert(uploads).values(values);
}

const VIDEO = { kind: 'video', contentType: 'video/mp4' } as const;

describe('checkUploadQuota', () => {
  it('counts photos, videos and bytes of the last 24 hours only', async () => {
    const viewer = await viewerAged(30 * DAY_MS);
    const { db } = testApp.deps;
    // Older than 24 hours: never counted, however many or large.
    await rows(viewer.userId, ago(DAY_MS + 30 * MINUTE_MS), 20, { ...VIDEO, declaredBytes: GIB });
    await rows(viewer.userId, ago(DAY_MS + 4 * HOUR_MS), 200, { declaredBytes: 1 });
    // Another user's rows are never counted.
    const other = await viewerAged(30 * DAY_MS);
    await rows(other.userId, ago(HOUR_MS), 10, VIDEO);

    // Nine videos in the last 24 hours, the oldest 23 hours and 59 minutes ago.
    await rows(viewer.userId, ago(DAY_MS - MINUTE_MS), 9, { ...VIDEO, declaredBytes: 1000 });
    expect(await checkUploadQuota(db, viewer, { kind: 'video', size: 1000 }, now)).toEqual({
      ok: true,
    });
    await rows(viewer.userId, ago(HOUR_MS), 1, { ...VIDEO, declaredBytes: 1000 });
    // The tenth is counted: an eleventh waits until the oldest counted row is 24 hours old.
    expect(await checkUploadQuota(db, viewer, { kind: 'video', size: 1000 }, now)).toEqual({
      ok: false,
      retryAfterSeconds: 60,
    });
    // Photos and videos are counted apart.
    expect(await checkUploadQuota(db, viewer, { kind: 'photo', size: 1000 }, now)).toEqual({
      ok: true,
    });

    // Bytes: the declared sizes of the last 24 hours plus this upload's size, every kind together.
    const bytesViewer = await viewerAged(30 * DAY_MS);
    await rows(bytesViewer.userId, ago(2 * HOUR_MS), 1, { declaredBytes: GIB - 1000 });
    await rows(bytesViewer.userId, ago(HOUR_MS), 1, { ...VIDEO, declaredBytes: 900 });
    expect(await checkUploadQuota(db, bytesViewer, { kind: 'photo', size: 100 }, now)).toEqual({
      ok: true,
    });
    expect(await checkUploadQuota(db, bytesViewer, { kind: 'photo', size: 101 }, now)).toEqual({
      ok: false,
      retryAfterSeconds: (DAY_MS - 2 * HOUR_MS) / SECOND_MS,
    });

    // Every purpose counts: 200 photos of avatars and posts together.
    const photoViewer = await viewerAged(30 * DAY_MS);
    await rows(photoViewer.userId, ago(3 * HOUR_MS), 100, { purpose: 'avatar', declaredBytes: 1 });
    await rows(photoViewer.userId, ago(HOUR_MS), 99, { declaredBytes: 1 });
    expect(await checkUploadQuota(db, photoViewer, { kind: 'photo', size: 1 }, now)).toEqual({
      ok: true,
    });
    await rows(photoViewer.userId, ago(MINUTE_MS), 1, { declaredBytes: 1 });
    expect(await checkUploadQuota(db, photoViewer, { kind: 'photo', size: 1 }, now)).toEqual({
      ok: false,
      retryAfterSeconds: (DAY_MS - 3 * HOUR_MS) / SECOND_MS,
    });
  });

  it('a new account turns established at exactly 7 days', async () => {
    const { db } = testApp.deps;
    // One millisecond short of 7 days: the new-account quota of 3 videos.
    const young = await viewerAged(7 * DAY_MS - 1);
    await rows(young.userId, ago(HOUR_MS), 3, { ...VIDEO, declaredBytes: 1000 });
    expect(await checkUploadQuota(db, young, { kind: 'video', size: 1000 }, now)).toEqual({
      ok: false,
      retryAfterSeconds: (DAY_MS - HOUR_MS) / SECOND_MS,
    });
    // At exactly 7 days the same rows are under the established quota.
    const aged = { ...young, createdAt: ago(7 * DAY_MS) };
    expect(await checkUploadQuota(db, aged, { kind: 'video', size: 1000 }, now)).toEqual({
      ok: true,
    });
    // The byte quotas differ by age as well: 300 MiB and 1 GiB.
    expect(await checkUploadQuota(db, young, { kind: 'photo', size: 314_572_800 }, now)).toEqual({
      ok: false,
      retryAfterSeconds: (DAY_MS - HOUR_MS) / SECOND_MS,
    });
    expect(await checkUploadQuota(db, aged, { kind: 'photo', size: 314_572_800 }, now)).toEqual({
      ok: true,
    });
  });
});
