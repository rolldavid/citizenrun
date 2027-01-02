import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import {
  dataExports,
  dataOwnerUploads,
  deadlineChangedRow,
  ingestSnapshot,
  insertRunRecords,
  fieldReports,
  markAccountDeleting,
  notifications,
  users,
} from '@citizenrun/db';
import type { Db } from '@citizenrun/db';
import { insertLoadingBundle } from '@citizenrun/db/bundle';
import {
  captureLogs,
  createTestBoss,
  fixtureVersion,
  getTestBucket,
  getTestDb,
  getTestObject,
  insertAdminAction,
  insertAiSpend,
  insertCandidacy,
  insertComment,
  insertConversation,
  insertDataBundle,
  insertDataExport,
  insertDeclaration,
  insertElection,
  insertFeedEvent,
  insertFeedFeature,
  insertFieldReport,
  insertFilingTrack,
  insertFollow,
  insertJurisdiction,
  insertLegalHold,
  insertMessage,
  insertModerationFlag,
  insertNotification,
  insertOffice,
  insertPerson,
  insertPost,
  insertPostMedia,
  insertPostTag,
  insertPushToken,
  insertRecordOverride,
  insertRecordReport,
  insertReport,
  insertSessionRow,
  insertUpload,
  insertUser,
  itWithFeedOpen,
  listTestKeys,
  noJobs,
  putTestObject,
  resetStorage,
  setUserDistricts,
  writeFixtureBundle,
  zzBundle,
  zzGeometry,
} from '@citizenrun/db/testing';
import { JOB_NAMES, newId, postItemKey } from '@citizenrun/shared';
import { createS3Client, messageMediaKeys, postMediaKeys } from '@citizenrun/shared/storage';
import type * as Shared from '@citizenrun/shared';
import type { JobName } from '@citizenrun/shared';
import { loadKeyRing } from '@citizenrun/shared/crypto';
import { FakeClock, marker } from '@citizenrun/shared/testing';
import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { accountDelete } from './jobs/account/delete.ts';
import { accountExport } from './jobs/account/export.ts';
import { aiLedgerSyncJob } from './jobs/ai/ledger-sync.ts';
import { exportKey, fieldReportsExport } from './jobs/bundle/field-reports-export.ts';
import { bundleLoad } from './jobs/bundle/load.ts';
import { bundlePoll } from './jobs/bundle/poll.ts';
import { bundleRevert } from './jobs/bundle/revert.ts';
import { cleanupRetention } from './jobs/cleanup/retention.ts';
import { uploadsCleanup } from './jobs/cleanup/uploads-cleanup.ts';
import {
  fixtureBlocker,
  fixtureRunRecord,
  fixtureSchedule,
  fixtureSnapshot,
  jsonBytes,
} from './jobs/data-ops/data-ops.fixtures.ts';
import { dataOpsDigest } from './jobs/data-ops/digest.ts';
import { OPS_LATEST_KEY, dataOpsIngest } from './jobs/data-ops/ingest.ts';
import { dataOpsSaveCopy } from './jobs/data-ops/save-copy.ts';
import { createDbSizeCheckJob } from './jobs/db/size-check.ts';
import { suggestionsBuildJob } from './jobs/feed/suggestions-build.ts';
import { legalDestroyJob } from './jobs/legal/destroy.ts';
import { legalHoldJob } from './jobs/legal/hold.ts';
import { avatarUpload, setAvatarColumns } from './lib/media/testing/avatar-upload.ts';
import { mediaProcessImage } from './jobs/media/process-image.ts';
import { mediaProcessVideo } from './jobs/media/process-video.ts';
import { mlExportJob } from './jobs/ml/export.ts';
import { modelsPollJob } from './jobs/ml/models-poll.ts';
import {
  feedModelFixture,
  feedParityFixture,
  metricsFixture,
} from './jobs/ml/models-poll.fixtures.ts';
import { moderatePhoto } from './jobs/moderate/photo.ts';
import { moderateRelease } from './jobs/moderate/release.ts';
import { moderateSweep } from './jobs/moderate/sweep.ts';
import { moderateText } from './jobs/moderate/text.ts';
import { notifyDeadlines } from './jobs/notify/deadlines.ts';
import { notifyEmail } from './jobs/notify/email.ts';
import { notifyEvent } from './jobs/notify/event.ts';
import { notifyPushReceipts } from './jobs/notify/push-receipts.ts';
import { notifyPush } from './jobs/notify/push.ts';
import { opsAlertJob } from './jobs/ops/alert.ts';
import { opsDeadJob } from './jobs/ops/dead.ts';
import { replayLogJob } from './jobs/ops/replay-log.ts';
import {
  RECORD_OVERRIDES_KEY,
  recordOverridesExport,
} from './jobs/records/record-overrides-export.ts';
import {
  RECORD_REPORTS_PREFIX,
  recordReportsExport,
  recordReportsExportKey,
} from './jobs/records/record-reports-export.ts';
import { recordReportsSla } from './jobs/records/record-reports-sla.ts';
import { reportsSla } from './jobs/reports/sla.ts';
import { scoreIssues } from './jobs/score/issues.ts';
import { scoreOffices } from './jobs/score/offices.ts';
import { tilesPrewarmJob } from './jobs/tiles/prewarm.ts';
import { PermanentJobError, RetryableJobError } from './jobs/types.ts';
import { sitemapBuild } from './jobs/web/sitemap-build.ts';
import { solidJpeg, truncated } from './lib/media/images.fixtures.ts';
import type { Bucket } from './lib/storage.ts';
import { QUEUE_REGISTRY } from './queues.ts';
import { testWorkerEnv } from './testing/env.ts';
import { insertEveryKind } from './testing/every-kind.ts';
import type { EveryKind } from './testing/every-kind.ts';
import { CaptureMailer } from './testing/fakes/mailer.ts';
import { createFakeOutbound } from './testing/fakes/outbound.ts';
import { FakeAi } from './testing/fakes/ai.ts';
import { FakeClassifier } from './testing/fakes/classifier.ts';
import { FakePush } from './testing/fakes/push.ts';
import { peekQueue, runJob, runQueued } from './testing/job.ts';

// TEST-privacy-logscan's worker suite: every queue runs over values carrying the marker on its
// success, retry and permanent-failure paths, or is listed with the reason it cannot carry one.

// The brand's contacts: null, as brand.json holds them until the owner gives them, or the fixture
// postal address a case sets, without which no email a user can turn off is sent (D-246).
const brand = vi.hoisted(() => ({ postalAddress: null as string | null }));
vi.mock('@citizenrun/shared', async (importOriginal) => {
  const real = await importOriginal<typeof Shared>();
  return {
    ...real,
    BRAND: {
      ...real.BRAND,
      get contacts() {
        return { ...real.BRAND.contacts, postalAddress: brand.postalAddress };
      },
    },
  };
});
const FIXTURE_POSTAL_ADDRESS = 'Fixture Address, Fixture City, ZZ 00000';

beforeEach(() => {
  brand.postalAddress = null;
});

type QueuePrivacy =
  | { covered: true; run: () => Promise<void>; noPermanentPath?: string; noSuccessPath?: string }
  | { covered: false; reason: string };

const EMPTY_PAYLOAD = 'reads no row and no object that carries user text; its payload is empty';

const ADMINS = 'admin@example.test,second@example.test';
// The fixed words of the job_failed subject, which no log line may carry.
const SUBJECT_WORDS = 'A job failed three times';

class RejectingMailer extends CaptureMailer {
  override sendEmail(): Promise<void> {
    return Promise.reject(new PermanentJobError('The provider refused the message.'));
  }
}

function anyLineHolds(text: string): boolean {
  return captureLogs().lines.some((line) => line.raw.includes(text));
}

// The data of every ops.alert job row in any state.
async function alertJobData(): Promise<string> {
  const rows = await getTestDb().execute<{ data: unknown }>(
    sql`select data from pgboss.job where name = 'ops.alert'`,
    'objects',
  );
  return JSON.stringify(rows.map((row) => row.data));
}

async function deadLetterPaths(): Promise<void> {
  // Success: the payload never enters a job row; only its source reaches the alert.
  const mailer = new CaptureMailer();
  const dead = await runJob(
    opsDeadJob,
    { note: marker() },
    { deadLetter: { queue: 'backup.check', jobId: newId(), errorClass: 'FixtureFailure' } },
  );
  expect(dead.outcome).toBe('completed');
  const ran = await runQueued({ queues: ['ops.alert'], mailer });
  expect(ran.map((job) => job.outcome)).toEqual(['completed']);
  expect(mailer.sent).toHaveLength(1);
  expect(mailer.sent[0]?.text).toContain('FixtureFailure');
  expect(JSON.stringify(mailer.sent)).not.toContain(marker());
  expect(await alertJobData()).not.toContain(marker());
  expect(anyLineHolds(marker())).toBe(false);

  // Retry: the alert queue is missing, the job fails and is retried.
  const boss = await createTestBoss();
  await boss.deleteQueue('ops.alert');
  try {
    const failed = await runJob(
      opsDeadJob,
      { note: marker() },
      { deadLetter: { queue: 'cost.check', jobId: newId(), errorClass: 'FixtureFailure' } },
    );
    expect(failed.outcome).toBe('failed');
  } finally {
    await boss.createQueue('ops.alert');
  }
  expect(anyLineHolds(marker())).toBe(false);
  // Permanent path: none. The payload is never parsed, so nothing in it can fail for good.
}

async function opsAlertPaths(): Promise<void> {
  const payload = {
    kind: 'job_failed',
    values: { queue: 'backup.check', jobId: newId(), errorClass: 'FixtureFailure' },
  } as const;
  const env = { ADMIN_EMAILS: ADMINS };

  const sent = await runJob(opsAlertJob, payload, { env });
  expect(sent.outcome).toBe('completed');
  expect(sent.mailer.sent).toHaveLength(1);
  expect(sent.mailer.sent[0]?.subject).toContain(SUBJECT_WORDS);

  const retrying = new CaptureMailer();
  retrying.failNext('5xx');
  const retried = await runJob(opsAlertJob, payload, { env, mailer: retrying });
  expect(retried.outcome).toBe('failed');

  const rejected = await runJob(opsAlertJob, payload, { env, mailer: new RejectingMailer() });
  expect(rejected.outcome).toBe('completed');

  expect(captureLogs().lines.length).toBeGreaterThan(0);
  for (const address of ADMINS.split(',')) {
    expect(anyLineHolds(address)).toBe(false);
  }
  expect(anyLineHolds('example.test')).toBe(false);
  expect(anyLineHolds(SUBJECT_WORDS)).toBe(false);
}

async function notifyEmailPaths(): Promise<void> {
  // The factory user's address carries the marker.
  const user = await insertUser(getTestDb());
  const address = user.email ?? '';
  expect(address).toContain(marker());
  const payload = { template: 'signin_method_added', userId: user.id, provider: 'apple' } as const;

  // Success: one message to that address; the address is in no log line.
  const sent = await runJob(notifyEmail, payload);
  expect(sent.outcome).toBe('completed');
  expect(sent.mailer.sent).toHaveLength(1);
  expect(sent.mailer.sent[0]?.to).toEqual([address]);

  // Retry: a provider outage makes the job throw.
  const retrying = new CaptureMailer();
  retrying.failNext('5xx');
  const retried = await runJob(notifyEmail, payload, { mailer: retrying });
  expect(retried.outcome).toBe('failed');
  expect(retrying.sent).toHaveLength(0);

  // Permanent: the user row is gone, so the job skips and completes.
  await getTestDb().delete(users).where(eq(users.id, user.id));
  const gone = await runJob(notifyEmail, payload);
  expect(gone.outcome).toBe('completed');
  expect(gone.mailer.sent).toHaveLength(0);
  expect(
    captureLogs().lines.some(
      (line) => line.parsed.event === 'email.skipped' && line.parsed.reason === 'no_user',
    ),
  ).toBe(true);

  expect(captureLogs().lines.length).toBeGreaterThan(0);
  expect(anyLineHolds(marker())).toBe(false);
  expect(anyLineHolds(address)).toBe(false);
  expect(anyLineHolds('example.test')).toBe(false);
}

// The scenario of the deletion and export tests; the user's address carries the marker.
async function everyKind(): Promise<EveryKind> {
  const env = testWorkerEnv();
  const kind = await insertEveryKind(
    getTestDb(),
    await getTestBucket('media'),
    loadKeyRing(env.APP_SECRET, env.APP_SECRET_PREVIOUS),
    new Date(Math.floor(Date.now() / 1000) * 1000),
  );
  expect(kind.user.email).toContain(marker());
  return kind;
}

function expectNoUserValueLogged(kind: EveryKind): void {
  expect(captureLogs().lines.length).toBeGreaterThan(0);
  expect(anyLineHolds(marker())).toBe(false);
  expect(anyLineHolds(kind.user.email)).toBe(false);
  expect(anyLineHolds(kind.user.id)).toBe(false);
  expect(anyLineHolds(kind.user.handle)).toBe(false);
  expect(anyLineHolds('example.test')).toBe(false);
  for (const value of kind.forbidden) {
    expect(anyLineHolds(value), 'a secret of the scenario').toBe(false);
  }
}

async function accountDeletePaths(ai: FakeAi | null = null): Promise<void> {
  const kind = await everyKind();
  expect(await messageBodyHoldsMarker(kind.social.otherMessageId)).toBe(true);
  await getTestDb().transaction((tx) => markAccountDeleting(tx, kind.user.id, noJobs));
  const payload = { userId: kind.user.id, skipDeferral: false };

  // Retry: Apple is configured and answers 503, so the job throws before it deletes anything.
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const down = createFakeOutbound();
  down.on('appleid.apple.com', 'POST', '/auth/revoke', () => ({ status: 503 }));
  const retried = await runJob(accountDelete, payload, {
    env: {
      APPLE_TEAM_ID: 'FIXTURETM1',
      APPLE_KEY_ID: 'FIXTUREKY1',
      APPLE_PRIVATE_KEY: privateKey.export({ format: 'pem', type: 'pkcs8' }),
    },
    outbound: down.fetch,
  });
  expect(retried.outcome).toBe('failed');
  expect(down.calls).toHaveLength(1);

  // Success: the account is deleted and the confirmation goes to the address.
  const deleted = await runJob(accountDelete, payload, { ai });
  expect(deleted.outcome).toBe('completed');
  expect(deleted.mailer.sent).toHaveLength(1);
  expect(deleted.mailer.sent[0]?.to).toEqual([kind.user.email]);

  // Permanent: the user row is already gone, so the job returns.
  const gone = await runJob(accountDelete, payload);
  expect(gone.outcome).toBe('completed');
  expect(
    captureLogs().lines.some(
      (line) => line.parsed.event === 'account.delete.skipped' && line.parsed.reason === 'gone',
    ),
  ).toBe(true);

  expectNoUserValueLogged(kind);

  // Held: with a report about each kind of their content open, the runs name counts only.
  const held = await everyKind();
  for (const target of [
    // This reason also holds the address and the sign-in subjects.
    {
      targetType: 'post',
      targetId: held.social.postIds[0] ?? '',
      reason: 'child_safety',
    },
    { targetType: 'comment', targetId: held.social.userCommentId },
    { targetType: 'user', targetId: held.user.id },
    { targetType: 'message', targetId: held.social.userPhotoMessageId },
    { targetType: 'room_message', targetId: held.rooms.answerId },
  ]) {
    await insertReport(getTestDb(), { reporterId: held.social.friendId, ...target });
  }
  await getTestDb().transaction((tx) => markAccountDeleting(tx, held.user.id, noJobs));
  for (let look = 0; look < 2; look += 1) {
    const kept = await runJob(accountDelete, { userId: held.user.id, skipDeferral: false }, { ai });
    expect(kept.outcome).toBe('completed');
    // The address is gone after the first run, so only that one could write to it.
    expect(kept.mailer.sent).toHaveLength(look === 0 ? 1 : 0);
  }
  expect(captureLogs().lines.some((line) => line.parsed.event === 'account.delete.held')).toBe(
    true,
  );
  expectNoUserValueLogged(held);
}

async function accountExportPaths(ai: FakeAi | null = null): Promise<void> {
  const kind = await everyKind();
  expect(await messageBodyHoldsMarker(kind.social.otherMessageId)).toBe(true);

  // Success: the file is written and the row is ready.
  const ready = await insertDataExport(getTestDb(), { userId: kind.user.id, status: 'queued' });
  const exported = await runJob(accountExport, { exportId: ready.id }, { ai });
  expect(exported.outcome).toBe('completed');

  // Retry: the media bucket does not exist, so the write fails and the job throws. The local
  // store creates a bucket on its first write, so the name is one no bucket can have.
  const media = await getTestBucket('media');
  const retrying = await insertDataExport(getTestDb(), { userId: kind.user.id, status: 'queued' });
  const retried = await runJob(
    accountExport,
    { exportId: retrying.id },
    { media: { client: media.client, bucket: `${media.bucket}_gone` } },
  );
  expect(retried.outcome).toBe('failed');

  // Permanent: the user is being deleted, so the row ends failed.
  const refused = await insertDataExport(getTestDb(), { userId: kind.user.id, status: 'queued' });
  await getTestDb().transaction((tx) => markAccountDeleting(tx, kind.user.id, noJobs));
  const failed = await runJob(accountExport, { exportId: refused.id });
  expect(failed.outcome).toBe('completed');
  const [row] = await getTestDb()
    .select({ status: dataExports.status })
    .from(dataExports)
    .where(eq(dataExports.id, refused.id));
  expect(row?.status).toBe('failed');

  expectNoUserValueLogged(kind);
}

// The media bucket under a name no bucket can have, so every call fails.
async function missingMediaBucket(): Promise<Bucket> {
  const media = await getTestBucket('media');
  return { client: media.client, bucket: `${media.bucket}_gone` };
}

// The test media bucket behind an endpoint nothing listens on, so every call fails in transport.
// A missing bucket name does not model an outage: the local store answers HeadObject on it with a
// bare 404, which reads as a missing upload and refuses the post for good.
async function unreachableMediaBucket(): Promise<Bucket> {
  const media = await getTestBucket('media');
  return {
    client: createS3Client({
      endpoint: 'http://127.0.0.1:1',
      region: 'us-east-1',
      accessKeyId: 'unreachable',
      secretAccessKey: 'unreachable',
      forcePathStyle: true,
    }),
    bucket: media.bucket,
  };
}

// No log line names an object key, the user or anything the factory marked.
function expectNoMediaValueLogged(
  user: { id: string; email: string | null },
  keys: readonly string[],
): void {
  expect(captureLogs().lines.length).toBeGreaterThan(0);
  expect(anyLineHolds(marker())).toBe(false);
  expect(anyLineHolds(user.id)).toBe(false);
  expect(anyLineHolds(user.email ?? marker())).toBe(false);
  expect(anyLineHolds('example.test')).toBe(false);
  expect(anyLineHolds('incoming/')).toBe(false);
  expect(anyLineHolds('avatars/')).toBe(false);
  expect(anyLineHolds('posts/')).toBe(false);
  for (const key of keys) {
    expect(anyLineHolds(key)).toBe(false);
  }
}

/**
 * A photo of a processing post by `author`, whose caption carries the marker: the post upload's
 * original under its key and an unfinished medium holding the keys the route writes.
 */
async function postPhotoOf(
  clock: FakeClock,
  author: { id: string },
  bytes: Uint8Array,
): Promise<{ postId: string; uploadId: string; keys: string[]; mediaId: string }> {
  const post = await insertPost(getTestDb(), {
    authorId: author.id,
    status: 'processing',
    caption: `Fixture caption ${marker()}`,
  });
  const upload = await insertUpload(getTestDb(), {
    userId: author.id,
    purpose: 'post',
    kind: 'photo',
    declaredBytes: bytes.byteLength,
    consumedAt: clock.now(),
  });
  await putTestObject('media', upload.key, bytes, 'image/jpeg');
  const mediaId = newId();
  const keys = postMediaKeys(post.id, mediaId, 'image');
  await insertPostMedia(getTestDb(), {
    id: mediaId,
    postId: post.id,
    uploadId: upload.id,
    unfinished: true,
    objectKey: keys.object,
    thumbKey: keys.thumb,
    posterKey: keys.poster,
  });
  return {
    postId: post.id,
    uploadId: upload.id,
    mediaId,
    keys: [upload.key, keys.object, keys.thumb],
  };
}

// Post photos: the author's email and the post's caption carry the marker.
async function postPhotoPaths(clock: FakeClock, user: { id: string }): Promise<string[]> {
  // Success: the photo passes and the post goes live.
  const passed = await postPhotoOf(clock, user, await solidJpeg(800, 600));
  const done = await runJob(
    mediaProcessImage,
    { target: 'post_media', mediaId: passed.mediaId },
    {
      clock,
    },
  );
  expect(done.outcome).toBe('completed');
  expect(captureLogs().lines.some((line) => line.parsed.event === 'media.done')).toBe(true);

  // Retry: the bucket is unreachable, so the job throws.
  const waiting = await postPhotoOf(clock, user, await solidJpeg(800, 600));
  const retried = await runJob(
    mediaProcessImage,
    { target: 'post_media', mediaId: waiting.mediaId },
    { clock, media: await unreachableMediaBucket() },
  );
  expect(retried.outcome).toBe('failed');

  // Permanent: a truncated JPEG is refused for good and the post fails.
  const broken = await postPhotoOf(clock, user, truncated(await solidJpeg(800, 600)));
  const refused = await runJob(
    mediaProcessImage,
    { target: 'post_media', mediaId: broken.mediaId },
    { clock },
  );
  expect(refused.outcome).toBe('completed');
  expect(
    captureLogs().lines.some(
      (line) =>
        line.parsed.event === 'media.failed' &&
        line.parsed.target === 'post_media' &&
        line.parsed.reason === 'undecodable',
    ),
  ).toBe(true);
  return [passed, waiting, broken].flatMap((photo) => [...photo.keys, photo.uploadId]);
}

async function mediaProcessImagePaths(): Promise<void> {
  const clock = new FakeClock();
  const user = await insertUser(getTestDb());
  expect(user.email).toContain(marker());

  // Success: the avatar passes and becomes the user's.
  const passed = await avatarUpload(clock, await solidJpeg(800, 600), { user });
  const done = await runJob(mediaProcessImage, passed.payload, { clock });
  expect(done.outcome).toBe('completed');
  const [row] = await getTestDb()
    .select({ avatarKey: users.avatarKey })
    .from(users)
    .where(eq(users.id, user.id));
  expect(row?.avatarKey).toBe(passed.keys.small);

  // Retry: the bucket is unreachable, so the job throws.
  const waiting = await avatarUpload(clock, await solidJpeg(800, 600), { user });
  const retried = await runJob(mediaProcessImage, waiting.payload, {
    clock,
    media: await missingMediaBucket(),
  });
  expect(retried.outcome).toBe('failed');

  // Permanent: a truncated JPEG is refused for good.
  const broken = await avatarUpload(clock, truncated(await solidJpeg(800, 600)), { user });
  const refused = await runJob(mediaProcessImage, broken.payload, { clock });
  expect(refused.outcome).toBe('completed');
  expect(
    captureLogs().lines.some(
      (line) => line.parsed.event === 'media.failed' && line.parsed.reason === 'undecodable',
    ),
  ).toBe(true);

  const postKeys = await postPhotoPaths(clock, user);

  expectNoMediaValueLogged(user, [
    ...[passed, waiting, broken].flatMap((fixture) => [fixture.upload.key, fixture.keys.small]),
    ...postKeys,
  ]);
}

/**
 * A video of a processing post by `author`, whose caption carries the marker: the post upload's
 * original under its key, declared video/mp4, and an unfinished medium holding the route's keys.
 */
async function postVideoOf(
  clock: FakeClock,
  author: { id: string },
  bytes: Uint8Array,
): Promise<{ uploadId: string; keys: string[]; mediaId: string }> {
  const post = await insertPost(getTestDb(), {
    authorId: author.id,
    status: 'processing',
    caption: `Fixture caption ${marker()}`,
  });
  const upload = await insertUpload(getTestDb(), {
    userId: author.id,
    purpose: 'post',
    kind: 'video',
    contentType: 'video/mp4',
    declaredBytes: bytes.byteLength,
    consumedAt: clock.now(),
  });
  await putTestObject('media', upload.key, bytes, 'video/mp4');
  const mediaId = newId();
  const keys = postMediaKeys(post.id, mediaId, 'video');
  await insertPostMedia(getTestDb(), {
    id: mediaId,
    postId: post.id,
    uploadId: upload.id,
    kind: 'video',
    unfinished: true,
    objectKey: keys.object,
    thumbKey: keys.thumb,
    posterKey: keys.poster,
  });
  return {
    uploadId: upload.id,
    mediaId,
    keys: [upload.key, keys.object, keys.thumb, ...(keys.poster === null ? [] : [keys.poster])],
  };
}

// Post videos: the author's email and the post's caption carry the marker. The success path needs
// the image's ffmpeg; process-video.media.test.ts covers it.
async function mediaProcessVideoPaths(): Promise<void> {
  const clock = new FakeClock();
  const user = await insertUser(getTestDb());
  expect(user.email).toContain(marker());
  // Bytes with no video magic number: neither 'ftyp' at byte 4 nor the EBML header at byte 0.
  const noise = new Uint8Array(randomBytes(4096));
  noise[0] = 0;
  noise[4] = 0;

  // Retry: the bucket is unreachable, so the job throws.
  const waiting = await postVideoOf(clock, user, noise);
  const retried = await runJob(
    mediaProcessVideo,
    { target: 'post_media', mediaId: waiting.mediaId },
    { clock, media: await unreachableMediaBucket() },
  );
  expect(retried.outcome).toBe('failed');

  // Permanent: random bytes declared video/mp4 are refused before any tool runs.
  const refusedVideo = await postVideoOf(clock, user, noise);
  const refused = await runJob(
    mediaProcessVideo,
    { target: 'post_media', mediaId: refusedVideo.mediaId },
    { clock },
  );
  expect(refused.outcome).toBe('completed');
  expect(
    captureLogs().lines.some(
      (line) =>
        line.parsed.event === 'media.failed' &&
        line.parsed.target === 'post_media' &&
        line.parsed.reason === 'bad_type',
    ),
  ).toBe(true);

  expectNoMediaValueLogged(user, [
    ...[waiting, refusedVideo].flatMap((video) => [...video.keys, video.uploadId]),
  ]);
}

// Text screening: captions, comments and bios carry the marker; the author's email carries it too.
async function moderateTextPaths(): Promise<void> {
  const clock = new FakeClock();
  const day = 24 * 60 * 60 * 1000;
  const author = await insertUser(getTestDb(), {
    createdAt: new Date(clock.now().getTime() - day),
    bio: `Fixture bio ${marker()}`,
    bioHeld: true,
  });
  expect(author.email).toContain(marker());
  const post = await insertPost(getTestDb(), {
    authorId: author.id,
    status: 'processing',
    caption: `Fixture caption ${marker()}`,
  });
  const comment = await insertComment(getTestDb(), {
    postId: post.id,
    authorId: author.id,
    status: 'pending',
  });
  expect(comment.body).toContain(marker());

  // Success with a screening client: each kind is sent and allowed.
  const ai = new FakeAi({ defaultOutcome: 'allow' });
  for (const [kind, targetId] of [
    ['caption', post.id],
    ['comment', comment.id],
    ['bio', author.id],
  ] as const) {
    const done = await runJob(
      moderateText,
      { kind, targetId, reason: 'new_account' },
      { clock, ai },
    );
    expect(done.outcome, kind).toBe('completed');
  }
  expect(ai.screenRequests).toHaveLength(3);

  // Success with no client: the fallback runs on a keyword comment.
  const keyword = await insertComment(getTestDb(), {
    postId: post.id,
    authorId: author.id,
    status: 'pending',
  });
  await insertModerationFlag(getTestDb(), {
    targetType: 'comment',
    targetId: keyword.id,
    field: null,
    source: 'keyword',
  });
  const fallback = await runJob(
    moderateText,
    { kind: 'comment', targetId: keyword.id, reason: 'keyword' },
    { clock, ai: null },
  );
  expect(fallback.outcome).toBe('completed');

  // Retry: the job is shut down during the call.
  const aborted = await insertComment(getTestDb(), {
    postId: post.id,
    authorId: author.id,
    status: 'pending',
  });
  const retried = await runJob(
    moderateText,
    { kind: 'comment', targetId: aborted.id, reason: 'new_account' },
    { clock, ai: new FakeAi({ defaultOutcome: 'allow' }), signal: AbortSignal.abort() },
  );
  expect(retried.outcome).toBe('failed');

  expect(anyLineHolds(author.id)).toBe(false);
  await expectNoMarkerOutsideRows();
}

// The ten-second release of a new account's comment, whose body carries the marker.
async function moderateReleasePaths(): Promise<void> {
  const clock = new FakeClock();
  const comment = await insertComment(getTestDb(), { status: 'pending' });
  expect(comment.body).toContain(marker());
  const done = await runJob(moderateRelease, { kind: 'comment', targetId: comment.id }, { clock });
  expect(done.outcome).toBe('completed');
  expect(captureLogs().lines.some((line) => line.parsed.event === 'moderate.released')).toBe(true);
  await expectNoMarkerOutsideRows();
}

// The photo second look on a mid-band post photo whose post caption and author carry the marker.
async function moderatePhotoPaths(): Promise<void> {
  const clock = new FakeClock();
  const author = await insertUser(getTestDb());
  expect(author.email).toContain(marker());
  const heldPhoto = async (label: 'nsfl' | 'nsfw', blurred: boolean): Promise<string> => {
    const post = await insertPost(getTestDb(), {
      authorId: author.id,
      status: 'held',
      caption: `Fixture caption ${marker()}`,
    });
    const media = await insertPostMedia(getTestDb(), {
      postId: post.id,
      withObject: true,
      nsfwScore: label === 'nsfw' ? 0.9 : 0.05,
      nsflScore: 0.5,
    });
    await insertModerationFlag(getTestDb(), {
      targetType: 'post_media',
      targetId: media.id,
      field: null,
      source: 'image',
      label,
      blurred,
    });
    return media.id;
  };

  // Success: the second look allows the photo.
  const allowed = await heldPhoto('nsfl', false);
  const done = await runJob(
    moderatePhoto,
    { target: 'post_media', mediaId: allowed },
    { clock, ai: new FakeAi({ defaultOutcome: 'allow' }) },
  );
  expect(done.outcome).toBe('completed');

  // Retry: the bucket is unreachable.
  const waiting = await heldPhoto('nsfl', false);
  const retried = await runJob(
    moderatePhoto,
    { target: 'post_media', mediaId: waiting },
    { clock, ai: new FakeAi({ defaultOutcome: 'allow' }), media: await missingMediaBucket() },
  );
  expect(retried.outcome).toBe('failed');

  // Permanent: an admin-only hold is refused by the guard.
  const refused = await heldPhoto('nsfw', true);
  const guarded = await runJob(
    moderatePhoto,
    { target: 'post_media', mediaId: refused },
    { clock, ai: new FakeAi({ defaultOutcome: 'allow' }) },
  );
  expect(guarded.outcome).toBe('permanent');

  expectNoMediaValueLogged(author, []);
  await expectNoMarkerOutsideRows();
}

// The sweep over a pending comment, a processed post and a held bio, each carrying the marker.
async function moderateSweepPaths(): Promise<void> {
  const clock = new FakeClock();
  const old = new Date(clock.now().getTime() - 5 * 60_000);
  const author = await insertUser(getTestDb(), {
    bio: `Fixture bio ${marker()}`,
    bioHeld: true,
  });
  const post = await insertPost(getTestDb(), {
    authorId: author.id,
    status: 'processing',
    caption: `Fixture caption ${marker()}`,
    createdAt: old,
  });
  await insertComment(getTestDb(), {
    postId: post.id,
    authorId: author.id,
    status: 'pending',
    createdAt: old,
  });
  const done = await runJob(moderateSweep, {}, { clock });
  expect(done.outcome).toBe('completed');
  const [line] = captureLogs()
    .lines.filter((entry) => entry.parsed.event === 'moderate.sweep.done')
    .map((entry) => entry.parsed);
  expect(line).toMatchObject({ comments: 1, posts: 1, failedPosts: 0, bios: 1 });
  expect(anyLineHolds(author.id)).toBe(false);
  await expectNoMarkerOutsideRows();
}

async function uploadsCleanupPaths(): Promise<void> {
  const clock = new FakeClock();
  const user = await insertUser(getTestDb());
  expect(user.email).toContain(marker());
  const old = await avatarUpload(clock, await solidJpeg(80, 60), { user });
  const payload = { scope: 'avatar', userId: user.id, uploadId: old.upload.id } as const;

  // Retry: the bucket is unreachable, so the job throws.
  const retried = await runJob(uploadsCleanup, payload, {
    clock,
    media: await missingMediaBucket(),
  });
  expect(retried.outcome).toBe('failed');

  // Success: the old avatar's original is deleted.
  const current = await avatarUpload(clock, await solidJpeg(80, 60), { user });
  await setAvatarColumns(user.id, { avatarKey: current.keys.small });
  const done = await runJob(uploadsCleanup, payload, { clock });
  expect(done.outcome).toBe('completed');
  expect(captureLogs().lines.some((line) => line.parsed.event === 'uploads.cleanup.done')).toBe(
    true,
  );

  // Success, scope `post`: a failed post's derivatives and original go.
  const failed = await postPhotoOf(clock, user, await solidJpeg(80, 60));
  await getTestDb().execute(
    sql`update posts set status = 'failed' where id = ${failed.postId}::uuid`,
  );
  for (const key of failed.keys.slice(1)) {
    await putTestObject('media', key, await solidJpeg(20, 20), 'image/jpeg');
  }
  const post = await runJob(
    uploadsCleanup,
    { scope: 'post', postId: failed.postId, uploadIds: [failed.uploadId] },
    { clock },
  );
  expect(post.outcome).toBe('completed');
  expect(
    captureLogs().lines.some(
      (line) => line.parsed.event === 'uploads.cleanup.done' && line.parsed.scope === 'post',
    ),
  ).toBe(true);

  expectNoMediaValueLogged(user, [old.upload.key, current.keys.small, ...failed.keys]);
}

const HOUR_MS = 60 * 60 * 1000;

async function cleanupRetentionPaths(): Promise<void> {
  const clock = new FakeClock();
  const createdAt = new Date(clock.now().getTime() - 25 * HOUR_MS);

  // Success: an unfinished sign-up is marked and its deletion job holds ids only.
  const user = await insertUser(getTestDb(), {
    createdAt,
    ageMethod: null,
    ageResult: null,
    ageSourceTier: null,
    ageCheckedAt: null,
  });
  expect(user.email).toContain(marker());
  const done = await runJob(cleanupRetention, { scope: 'hourly' }, { clock });
  expect(done.outcome).toBe('completed');
  const jobs = await peekQueue('account.delete');
  expect(jobs.map((job) => job.data)).toEqual([{ userId: user.id, skipDeferral: false }]);
  expect(JSON.stringify(jobs)).not.toContain(marker());

  // Retry: the media bucket does not exist and one stale upload waits, so H4 throws.
  const stale = await insertUpload(getTestDb(), { createdAt });
  const retried = await runJob(
    cleanupRetention,
    { scope: 'hourly' },
    { clock, media: await missingMediaBucket() },
  );
  expect(retried.outcome).toBe('failed');

  expectNoMediaValueLogged(user, [stale.key]);
  expect(anyLineHolds(stale.userId)).toBe(false);
}

const BUNDLE_TODAY = '2027-01-15';
const BUNDLE_NOW = new Date('2027-01-15T06:00:00Z');

// A name the store refuses, so neither a read nor a write can create it.
async function missingDataBucket(): Promise<Bucket> {
  const data = await getTestBucket('data');
  return { client: data.client, bucket: `${data.bucket}_gone` };
}

// The data of every job row of every queue, in any state.
async function allJobData(): Promise<string> {
  const rows = await getTestDb().execute<{ data: unknown }>(
    sql`select data from pgboss.job`,
    'objects',
  );
  return JSON.stringify(rows.map((row) => row.data));
}

/** Publishes a ZZ bundle whose first person's name carries the marker and inserts its loading row. */
async function markedBundle(minute: number): Promise<string> {
  const files = zzBundle({ today: BUNDLE_TODAY, offices: 2 });
  const person = files.people?.[0];
  if (person === undefined) {
    throw new Error('The fixture has no person.');
  }
  person.name = `Fixture Holder ${marker()}`;
  const version = fixtureVersion(`2027-01-15T06:${String(minute).padStart(2, '0')}:00Z`, 'full');
  await writeFixtureBundle({ version, files, geometry: zzGeometry(), pointer: true });
  const bundleId = await getTestDb().transaction((tx) =>
    insertLoadingBundle(tx, { version, kind: 'full' }),
  );
  if (bundleId === null) {
    throw new Error('The bundle row exists.');
  }
  return bundleId;
}

async function markedPeople(): Promise<number> {
  const [found] = await getTestDb().execute<{ n: number }>(
    sql`select count(*)::int as n from people where name like ${`%${marker()}%`}`,
    'objects',
  );
  return found?.n ?? 0;
}

async function expectNoMarkerOutsideRows(): Promise<void> {
  expect(captureLogs().lines.length).toBeGreaterThan(0);
  expect(anyLineHolds(marker())).toBe(false);
  expect(await allJobData()).not.toContain(marker());
  expect(await alertJobData()).not.toContain(marker());
}

async function bundleLoadPaths(): Promise<void> {
  const clock = new FakeClock(BUNDLE_NOW);
  // Retry: the data bucket does not exist, so the manifest read throws.
  const failing = await markedBundle(0);
  const retried = await runJob(
    bundleLoad,
    { bundleId: failing, mode: 'new' },
    { clock, storage: { data: await missingDataBucket() } },
  );
  expect(retried.outcome).toBe('failed');

  // Success: the marked name is stored, and is in no log line, job payload or alert.
  const done = await runJob(bundleLoad, { bundleId: failing, mode: 'new' }, { clock });
  expect(done.outcome).toBe('completed');
  expect(await markedPeople()).toBe(1);

  // Permanent: an unknown bundle.
  const unknown = await runJob(bundleLoad, { bundleId: newId(), mode: 'new' }, { clock });
  expect(unknown.outcome).toBe('permanent');
  await expectNoMarkerOutsideRows();
}

async function bundlePollPaths(): Promise<void> {
  const clock = new FakeClock(BUNDLE_NOW);
  await markedBundle(0);
  // Retry: the data bucket does not exist, so writing loader.json throws.
  const retried = await runJob(
    bundlePoll,
    {},
    { clock, storage: { data: await missingDataBucket() } },
  );
  expect(retried.outcome).toBe('failed');
  // Success: the pointer names a bundle whose rows carry the marker; nothing of them is read.
  const done = await runJob(bundlePoll, {}, { clock });
  expect(done.outcome).toBe('completed');
  await expectNoMarkerOutsideRows();
}

async function bundleRevertPaths(): Promise<void> {
  const clock = new FakeClock(BUNDLE_NOW);
  const bundleId = await markedBundle(0);
  expect((await runJob(bundleLoad, { bundleId, mode: 'new' }, { clock })).outcome).toBe(
    'completed',
  );
  const adminId = newId();
  // Permanent: a sample bundle is never reverted.
  const sample = await insertDataBundle(getTestDb(), {
    version: 'sample-20270101T000000Z-full',
    status: 'loaded',
    loadedAt: BUNDLE_NOW,
  });
  const refused = await runJob(bundleRevert, { bundleId: sample.id, adminId }, { clock });
  expect(refused.outcome).toBe('permanent');
  // Success: the marked person is retired, never logged.
  const done = await runJob(bundleRevert, { bundleId, adminId }, { clock });
  expect(done.outcome).toBe('completed');
  expect(await markedPeople()).toBe(1);
  await expectNoMarkerOutsideRows();
  expect(anyLineHolds(adminId)).toBe(false);
}

async function scoreIssuesPaths(): Promise<void> {
  const clock = new FakeClock(BUNDLE_NOW);
  const bundleId = await markedBundle(0);
  expect((await runJob(bundleLoad, { bundleId, mode: 'new' }, { clock })).outcome).toBe(
    'completed',
  );
  const ran = await runQueued({ queues: ['score.issues'], clock });
  expect(ran.map((job) => job.outcome)).toEqual(['completed']);
  expect((await runJob(scoreIssues, { scope: 'all' }, { clock })).outcome).toBe('completed');
  await expectNoMarkerOutsideRows();
}

async function scoreOfficesPaths(): Promise<void> {
  const clock = new FakeClock(BUNDLE_NOW);
  const db = getTestDb();
  const checkedAt = BUNDLE_NOW.toISOString();
  const office = await insertOffice(db, {
    title: `Fixture Office ${marker()}`,
    filingFeeCents: 10_000,
    fieldMeta: {
      filing_fee_cents: {
        source_url: 'https://example.test/fixture-fee',
        quote: `Fixture fee quote ${marker()}`,
        confidence: 'high',
        checked_at: checkedAt,
      },
    },
  });
  const election = await insertElection(
    db,
    { officeId: office.id, electionDate: '2027-11-02', turnoutClass: 'odd_year_general' },
    { now: BUNDLE_NOW },
  );
  await insertFilingTrack(
    db,
    { electionId: election.id, quote: `Fixture track quote ${marker()}` },
    { now: BUNDLE_NOW },
  );
  // Retry: a shutdown before the first batch fails the job for a retry and writes nothing.
  const controller = new AbortController();
  controller.abort();
  const stopped = await runJob(
    scoreOffices,
    { scope: 'all', reason: 'manual' },
    { clock, signal: controller.signal },
  );
  expect(stopped.outcome).toBe('failed');
  expect(stopped.error).toBeInstanceOf(RetryableJobError);
  // Success: the office is scored and nothing of its text reaches a log line or a job row.
  const done = await runJob(scoreOffices, { scope: 'all', reason: 'nightly' }, { clock });
  expect(done.outcome).toBe('completed');
  const [scored] = await db.execute<{ ease: string | null }>(
    sql`select ease::text as ease from offices where id = ${office.id}::uuid`,
    'objects',
  );
  expect(scored?.ease).not.toBeNull();
  await expectNoMarkerOutsideRows();
  expect(anyLineHolds(office.id)).toBe(false);
}

async function tilesPrewarmPaths(): Promise<void> {
  const db = getTestDb();
  const office = await insertOffice(db, { title: `Fixture Office ${marker()}` });
  // Retry: the media bucket does not exist, so the first PutObject throws and nothing switches.
  const retried = await runJob(
    tilesPrewarmJob,
    { reason: 'score' },
    { media: await missingMediaBucket() },
  );
  expect(retried.outcome).toBe('failed');
  const warming = await db.execute<{ status: string }>(
    sql`select status from tile_versions`,
    'objects',
  );
  expect(warming.map((row) => row.status)).toEqual(['warming']);
  // Success: the tiles are written and no line names a tile key, the office or its text.
  const done = await runJob(tilesPrewarmJob, { reason: 'manual' });
  expect(done.outcome).toBe('completed');
  const [current] = await db.execute<{ version: string }>(
    sql`select version from tile_versions where status = 'current'`,
    'objects',
  );
  expect(current).toBeDefined();
  expect(await listTestKeys('media', `tiles/${current?.version ?? ''}/`)).not.toEqual([]);
  await expectNoMarkerOutsideRows();
  expect(anyLineHolds('tiles/')).toBe(false);
  expect(anyLineHolds(office.id)).toBe(false);
}

async function fieldReportsExportPaths(): Promise<void> {
  const clock = new FakeClock(BUNDLE_NOW);
  const report = await insertFieldReport(getTestDb(), {
    message: `Fixture field note ${marker()}`,
    sourceUrl: 'https://elections.example.test/fees',
  });
  // Retry: the data bucket does not exist, so the put throws and nothing is marked exported.
  const retried = await runJob(
    fieldReportsExport,
    {},
    { clock, storage: { data: await missingDataBucket() } },
  );
  expect(retried.outcome).toBe('failed');
  const [unmarked] = await getTestDb()
    .select({ exportedAt: fieldReports.exportedAt })
    .from(fieldReports)
    .where(eq(fieldReports.id, report.id));
  expect(unmarked?.exportedAt).toBeNull();

  // Success: the object holds the five keys only, and neither the marker nor the user.
  const done = await runJob(fieldReportsExport, {}, { clock });
  expect(done.outcome).toBe('completed');
  // Earlier files on this worker may have left exports of their own; this run's key is its job's.
  const key = exportKey(BUNDLE_NOW, done.ctx.job.id);
  expect(await listTestKeys('data', 'field-reports/')).toContain(key);
  const bytes = await getTestObject('data', key);
  expect(bytes).not.toBeNull();
  const text = gunzipSync(bytes ?? new Uint8Array()).toString('utf8');
  const rows = text
    .split('\n')
    .filter((line) => line !== '')
    .map((line): unknown => JSON.parse(line));
  expect(rows.map((row) => Object.keys(row as object).sort())).toEqual([
    ['created_at', 'field', 'office_slug', 'report_id', 'source_url'],
  ]);
  expect(text).not.toContain(marker());
  expect(text).not.toContain(report.userId ?? marker());
  await expectNoMarkerOutsideRows();
  expect(anyLineHolds(report.userId ?? marker())).toBe(false);
}

async function recordReportsExportPaths(): Promise<void> {
  const clock = new FakeClock(BUNDLE_NOW);
  const report = await insertRecordReport(getTestDb());
  expect(report.note).toContain(marker());
  // Retry: the data bucket does not exist, so the put throws and nothing is marked exported.
  const retried = await runJob(
    recordReportsExport,
    {},
    { clock, storage: { data: await missingDataBucket() } },
  );
  expect(retried.outcome).toBe('failed');

  // Success: the object holds the report's target and link, never the note or the reporter.
  const done = await runJob(recordReportsExport, {}, { clock });
  expect(done.outcome).toBe('completed');
  const key = recordReportsExportKey(BUNDLE_NOW, done.ctx.job.id);
  expect(await listTestKeys('data', RECORD_REPORTS_PREFIX)).toContain(key);
  const text = gunzipSync((await getTestObject('data', key)) ?? new Uint8Array()).toString('utf8');
  expect(text).toContain(report.id);
  expect(text).not.toContain(marker());
  expect(text).not.toContain(report.reporterId ?? marker());

  // Permanent: a stored row the export schema refuses; its note stays out of every line.
  await insertRecordReport(getTestDb(), {
    sourceUrl: 'https://',
    targetKey: 'fec:2026:C99999801:C99999909:direct',
  });
  const failed = await runJob(recordReportsExport, {}, { clock });
  expect(failed.outcome).toBe('permanent');
  await expectNoMarkerOutsideRows();
  expect(anyLineHolds(report.reporterId ?? marker())).toBe(false);
}

async function recordOverridesExportPaths(): Promise<void> {
  const clock = new FakeClock(BUNDLE_NOW);
  const admin = await insertUser(getTestDb(), { role: 'admin' });
  const report = await insertRecordReport(getTestDb());
  expect(report.note).toContain(marker());
  await insertRecordOverride(getTestDb(), { createdBy: admin.id, reportId: report.id });
  // Retry: the data bucket does not exist, so the put throws.
  const retried = await runJob(
    recordOverridesExport,
    {},
    { clock, storage: { data: await missingDataBucket() } },
  );
  expect(retried.outcome).toBe('failed');

  // Success: the object names the report by id, never its note or the admin.
  const done = await runJob(recordOverridesExport, {}, { clock });
  expect(done.outcome).toBe('completed');
  const text = gunzipSync(
    (await getTestObject('data', RECORD_OVERRIDES_KEY)) ?? new Uint8Array(),
  ).toString('utf8');
  expect(text).toContain(report.id);
  expect(text).not.toContain(marker());
  expect(text).not.toContain(admin.id);

  // Permanent: a stored value the export schema refuses.
  await insertRecordOverride(getTestDb(), {
    targetKey: 'fec:2026:C99999801:C99999909:direct',
    value: { target_type: 'money_row', action: 'withdraw', fixture: true },
  });
  const failed = await runJob(recordOverridesExport, {}, { clock });
  expect(failed.outcome).toBe('permanent');
  await expectNoMarkerOutsideRows();
  expect(anyLineHolds(admin.id)).toBe(false);
}

// A send that always fails, so a job that only enqueues takes its retry path.
function failingEnqueue(): Promise<string | null> {
  return Promise.reject(new RetryableJobError('fixture enqueue failure'));
}

// An open removal request whose requester and text hold the marker, due within the hour.
async function insertMarkedRemovalRequest(now: Date): Promise<string> {
  const id = newId();
  await getTestDb().execute(
    sql`insert into removal_requests
          (id, kind, requester_name, requester_contact, description, received_at, due_at)
        values (${id}::uuid, 'photo', ${`Fixture requester ${marker()}`},
                ${`fixture-${marker()}@example.test`}, ${`Fixture description ${marker()}`},
                ${now.toISOString()}::timestamptz,
                ${new Date(now.getTime() + 60 * 60 * 1000).toISOString()}::timestamptz)`,
  );
  return id;
}

async function reportsSlaPaths(): Promise<void> {
  const clock = new FakeClock(BUNDLE_NOW);
  const requestId = await insertMarkedRemovalRequest(BUNDLE_NOW);
  const report = await insertRecordReport(getTestDb(), { dueAt: BUNDLE_NOW });
  expect(report.note).toContain(marker());
  // An open report past its clock, its note on a post whose caption carries the marker.
  const late = await insertReport(getTestDb(), {
    createdAt: new Date(BUNDLE_NOW.getTime() - 21 * HOUR_MS),
  });
  expect(late.note).toContain(marker());

  // Retry: the alert cannot be sent.
  const retried = await runJob(reportsSla, { scope: 'hourly' }, { clock, enqueue: failingEnqueue });
  expect(retried.outcome).toBe('failed');

  // Success: the alert names the request by id only, and the digest carries counts only.
  expect((await runJob(reportsSla, { scope: 'hourly' }, { clock })).outcome).toBe('completed');
  expect((await peekQueue('notify.event')).map((job) => job.data)).toEqual([
    { event: 'admin_alert', kind: 'report_sla', subjectType: 'report', subjectId: late.id },
    {
      event: 'admin_alert',
      kind: 'removal_due',
      subjectType: 'removal_request',
      subjectId: requestId,
    },
  ]);
  expect((await runJob(reportsSla, { scope: 'digest' }, { clock })).outcome).toBe('completed');
  await expectNoMarkerOutsideRows();
}

async function recordReportsSlaPaths(): Promise<void> {
  const clock = new FakeClock(BUNDLE_NOW);
  const report = await insertRecordReport(getTestDb(), { dueAt: BUNDLE_NOW });
  expect(report.note).toContain(marker());

  // Retry: the alert cannot be sent.
  const retried = await runJob(recordReportsSla, {}, { clock, enqueue: failingEnqueue });
  expect(retried.outcome).toBe('failed');

  // Success: the alert names the report by id only.
  expect((await runJob(recordReportsSla, {}, { clock })).outcome).toBe('completed');
  expect((await peekQueue('notify.event')).map((job) => job.data)).toEqual([
    {
      event: 'admin_alert',
      kind: 'record_report_overdue',
      subjectType: 'record_report',
      subjectId: report.id,
    },
  ]);
  await expectNoMarkerOutsideRows();
}

async function dbSizeCheckPaths(): Promise<void> {
  // Success over the line with the fake reader: the alert's values hold only gb and pct.
  const over = createDbSizeCheckJob({
    databases: () => Promise.resolve(15_500_000_000),
    wal: () => Promise.resolve(0),
  });
  expect((await runJob(over, {})).outcome).toBe('completed');
  const alerts = await peekQueue('ops.alert');
  expect(alerts.map((alert) => alert.data)).toEqual([
    { kind: 'db_size_high', values: { gb: 15.5, pct: '16%' } },
  ]);
  // Retry: a failed read fails the job and sends nothing more.
  const failing = createDbSizeCheckJob({
    databases: () => Promise.reject(new Error(`fixture read failure ${marker()}`)),
    wal: () => Promise.resolve(0),
  });
  expect((await runJob(failing, {})).outcome).toBe('failed');
  expect(anyLineHolds(marker())).toBe(false);
  expect(await alertJobData()).not.toContain(marker());
}

// The data operations jobs: no log line holds a saved file's name, a key's name part, an email
// address or a URL; their values are ids, counts, keys of invalid pipeline files and dates.
function expectNoFileDetailLogged(names: readonly string[]): void {
  expect(captureLogs().lines.length).toBeGreaterThan(0);
  for (const name of [marker(), ...names]) {
    expect(anyLineHolds(name), name).toBe(false);
  }
  expect(anyLineHolds('owner-saves/')).toBe(false);
  expect(anyLineHolds('@')).toBe(false);
  expect(anyLineHolds('http')).toBe(false);
}

// A run record whose free fields carry the marker, under the day of BUNDLE_NOW.
async function putMarkedRunRecord(): Promise<void> {
  const record = fixtureRunRecord(BUNDLE_NOW, {
    scope: `fixture ${marker()}`,
    error_class: `Fixture${marker()}`,
  });
  await putTestObject(
    'data',
    `reports/runs/${BUNDLE_TODAY}/${record.record_id}.json`,
    jsonBytes(record),
    'application/json',
  );
}

async function dataOpsIngestPaths(): Promise<void> {
  const clock = new FakeClock(BUNDLE_NOW);
  await putTestObject(
    'data',
    OPS_LATEST_KEY,
    jsonBytes(
      fixtureSnapshot(BUNDLE_NOW, {
        blockers: [
          fixtureBlocker('owner_file:zz-roster', {
            title: `Fixture ${marker()}`,
            reason: `fixture ${marker()}`,
          }),
        ],
      }),
    ),
    'application/json',
  );
  await putMarkedRunRecord();
  // An invalid record whose bytes carry the marker is logged by its key only.
  await putTestObject(
    'data',
    `reports/runs/${BUNDLE_TODAY}/${newId()}.json`,
    new TextEncoder().encode(`{"scope":"${marker()}"`),
    'application/json',
  );
  // Retry: the data bucket does not exist, so the snapshot read throws.
  const retried = await runJob(
    dataOpsIngest,
    {},
    { clock, storage: { data: await missingDataBucket() } },
  );
  expect(retried.outcome).toBe('failed');
  // Success: the snapshot and the record are stored; nothing of them is logged.
  expect((await runJob(dataOpsIngest, {}, { clock })).outcome).toBe('completed');
  await expectNoMarkerOutsideRows();
  expectNoFileDetailLogged([]);
}

async function insertMarkedUpload(): Promise<{ id: string; mediaKey: string; fileName: string }> {
  const id = newId();
  const mediaKey = `owner-saves/u-${id}.pdf`;
  const fileName = `Fixture ${marker()} roster.pdf`;
  await getTestDb().insert(dataOwnerUploads).values({
    id,
    folder: 'zz',
    fileName,
    contentType: 'application/pdf',
    declaredBytes: 14,
    mediaKey,
    createdAt: BUNDLE_NOW,
    completedAt: BUNDLE_NOW,
  });
  await putTestObject(
    'media',
    mediaKey,
    new TextEncoder().encode('fixture object'),
    'application/pdf',
  );
  return { id, mediaKey, fileName };
}

async function dataOpsSaveCopyPaths(): Promise<void> {
  const clock = new FakeClock(BUNDLE_NOW);
  const upload = await insertMarkedUpload();
  // Retry: the data bucket does not exist, so the copy throws.
  const retried = await runJob(
    dataOpsSaveCopy,
    { uploadId: upload.id },
    { clock, storage: { data: await missingDataBucket() } },
  );
  expect(retried.outcome).toBe('failed');
  // Success: copied beside its sidecar, which holds the name; no log line does.
  expect((await runJob(dataOpsSaveCopy, { uploadId: upload.id }, { clock })).outcome).toBe(
    'completed',
  );
  expect(await listTestKeys('data', 'owner-saves/zz/')).toHaveLength(2);
  // A missing object completes with its reason.
  const gone = await insertMarkedUpload();
  await getTestDb().delete(dataOwnerUploads).where(eq(dataOwnerUploads.id, gone.id));
  const unknown = await runJob(dataOpsSaveCopy, { uploadId: gone.id }, { clock });
  expect(unknown.outcome).toBe('completed');
  await expectNoMarkerOutsideRows();
  expectNoFileDetailLogged([upload.fileName, `u-${upload.id}.pdf`, `u-${gone.id}.pdf`]);
}

async function dataOpsDigestPaths(): Promise<void> {
  const clock = new FakeClock(BUNDLE_NOW);
  // Free text sits where the digest never reads: a blocker's reason and host, a record's scope
  // and error class, an upload's file name. Titles and states are the digest's own lines.
  await getTestDb().transaction((tx) =>
    ingestSnapshot(
      tx,
      fixtureSnapshot(BUNDLE_NOW, {
        blockers: [
          fixtureBlocker('owner_file:zz-roster', {
            reason: `fixture ${marker()}`,
            host: `${marker().toLowerCase()}.example.test`,
          }),
        ],
        schedules: [fixtureSchedule()],
      }),
      BUNDLE_NOW,
    ),
  );
  await insertRunRecords(getTestDb(), [
    fixtureRunRecord(new Date(BUNDLE_NOW.getTime() - 3_600_000), {
      outcome: 'failure',
      exit_code: 1,
      scope: `fixture ${marker()}`,
      error_class: `Fixture${marker()}`,
    }),
  ]);
  const upload = await insertMarkedUpload();
  // Retry: the alert cannot be sent.
  const retried = await runJob(dataOpsDigest, {}, { clock, enqueue: failingEnqueue });
  expect(retried.outcome).toBe('failed');
  // Success: one alert whose strings are lines, a date and the link only.
  expect((await runJob(dataOpsDigest, {}, { clock })).outcome).toBe('completed');
  const alerts = await peekQueue('ops.alert');
  expect(alerts).toHaveLength(1);
  const data = JSON.stringify(alerts[0]?.data);
  expect(data).not.toContain(marker());
  expect(data).not.toContain(marker().toLowerCase());
  expect(data).not.toContain('@');
  expect(data.match(/https?:/g)).toHaveLength(1);
  await expectNoMarkerOutsideRows();
  expectNoFileDetailLogged([upload.fileName]);
}

// A 14-day reminder: 2027-04-01 is 14 days after 2027-03-18 in New York.
const DEADLINE_RUN_AT = '2027-03-18T16:05:00.000Z';
const DEADLINE_CLOSES_ON = '2027-04-01';
const REMINDER_EMAIL_ON = { deadline_reminder: { push: true, email: true } };

class FixtureDatabaseError extends Error {
  override readonly name = 'FixtureDatabaseError';
}

/** The test database, except that every transaction fails with an error holding the marker. */
function failingTransactionsDb(): Db {
  const db = getTestDb();
  return new Proxy(db, {
    get(target, property, receiver) {
      if (property === 'transaction') {
        return () => Promise.reject(new FixtureDatabaseError(`fixture failure ${marker()}`));
      }
      return Reflect.get(target, property, receiver) as unknown;
    },
  });
}

type DeadlineWorld = { officeId: string; electionId: string };

/**
 * An office of a fixture county in state ZZ (New York's zone) whose next election's track closes
 * on DEADLINE_CLOSES_ON: nonpartisan by default, or the primary of `party`.
 */
async function deadlineWorld(party: string | null = null): Promise<DeadlineWorld> {
  const db = getTestDb();
  await db.execute(sql`insert into state_rules (state) values ('ZZ') on conflict do nothing`);
  const jurisdiction = await insertJurisdiction(db, {
    name: 'Fixture County',
    state: 'ZZ',
    timezone: 'America/New_York',
  });
  const office = await insertOffice(db, {
    jurisdictionId: jurisdiction.id,
    partisan: party !== null,
  });
  const election = await insertElection(db, {
    officeId: office.id,
    kind: party === null ? 'general' : 'primary',
    party,
    electionDate: '2027-11-02',
  });
  await insertFilingTrack(db, {
    electionId: election.id,
    track: party === null ? 'nonpartisan' : 'party_primary',
    closesOn: DEADLINE_CLOSES_ON,
    closesTime: '17:00',
    confidence: 'high',
    sourceUrl: 'https://elections.example.test/fixture-county/filing',
  });
  await db.execute(
    sql`update offices o
        set next_election_id = e.id, next_filing_deadline = e.filing_deadline
        from elections e
        where o.id = ${office.id}::uuid and e.id = ${election.id}::uuid`,
  );
  return { officeId: office.id, electionId: election.id };
}

async function notificationTargets(): Promise<string> {
  const rows = await getTestDb().select({ target: notifications.target }).from(notifications);
  return JSON.stringify(rows.map((row) => row.target));
}

async function notifyDeadlinesPaths(): Promise<void> {
  const clock = new FakeClock(DEADLINE_RUN_AT);
  const world = await deadlineWorld();
  // The declarer's address carries the marker; a step of the plan holds it too.
  const user = await insertUser(getTestDb(), { notificationSettings: REMINDER_EMAIL_ON });
  expect(user.email).toContain(marker());
  await insertDeclaration(getTestDb(), {
    userId: user.id,
    officeId: world.officeId,
    planState: { steps: { [marker().toLowerCase()]: { done: true, done_at: DEADLINE_RUN_AT } } },
  });

  // Retry: the batch's transaction fails, so nothing is written or queued.
  const retried = await runJob(notifyDeadlines, {}, { clock, db: failingTransactionsDb() });
  expect(retried.outcome).toBe('failed');
  expect(await notificationTargets()).toBe('[]');

  // Success: one reminder row, and a push and an email job that hold its id only.
  const done = await runJob(notifyDeadlines, {}, { clock });
  expect(done.outcome).toBe('completed');
  const rows = await getTestDb()
    .select({ id: notifications.id, type: notifications.type })
    .from(notifications)
    .where(eq(notifications.userId, user.id));
  expect(rows.map((row) => row.type)).toEqual(['deadline_reminder']);
  const id = rows[0]?.id;
  expect((await peekQueue('notify.push')).map((job) => job.data)).toEqual([
    { kind: 'notification', notificationId: id, sessionIds: null },
  ]);
  expect((await peekQueue('notify.email')).map((job) => job.data)).toEqual([
    { template: 'deadline_reminder', notificationId: id },
  ]);
  // Permanent path: none (the row's reason).

  await expectNoMarkerOutsideRows();
  expect(await notificationTargets()).not.toContain(marker().toLowerCase());
  expect(anyLineHolds(user.email ?? marker())).toBe(false);
  expect(anyLineHolds(user.id)).toBe(false);
  expect(anyLineHolds('FixtureDatabaseError')).toBe(true);
}

async function notificationTypes(userId: string): Promise<string[]> {
  const rows = await getTestDb()
    .select({ type: notifications.type })
    .from(notifications)
    .where(eq(notifications.userId, userId));
  return rows.map((row) => row.type);
}

async function notifyEventPaths(): Promise<void> {
  const db = getTestDb();
  const clock = new FakeClock(DEADLINE_RUN_AT);
  const world = await deadlineWorld();
  // The follower's address and push token carry the marker, and so does the declarer's plan.
  const follower = await insertUser(db);
  expect(follower.email).toContain(marker());
  await insertFollow(db, {
    followerId: follower.id,
    targetType: 'office',
    targetId: world.officeId,
  });
  const token = await insertPushToken(db, { userId: follower.id });
  const declaration = await insertDeclaration(db, {
    officeId: world.officeId,
    public: true,
    announcedAt: null,
    planState: { steps: { [marker().toLowerCase()]: { done: true, done_at: DEADLINE_RUN_AT } } },
  });
  const payload = { event: 'public_declaration', declarationId: declaration.id } as const;

  // Retry: the batch's transaction fails, so nothing is written or queued.
  const retried = await runJob(notifyEvent, payload, { clock, db: failingTransactionsDb() });
  expect(retried.outcome).toBe('failed');
  expect(await notificationTargets()).toBe('[]');
  expect(await peekQueue('notify.push')).toEqual([]);

  // Success: the follower's row, and a debounced group push that holds the user's id only.
  const done = await runJob(notifyEvent, payload, { clock });
  expect(done.outcome).toBe('completed');
  expect(await notificationTypes(follower.id)).toEqual(['public_declaration']);
  expect((await peekQueue('notify.push')).map((job) => job.data)).toEqual([
    { kind: 'group', userId: follower.id, type: 'public_declaration', sessionIds: null },
  ]);

  // Permanent: a declaration that is gone is dropped without a row and without a retry.
  const gone = await runJob(
    notifyEvent,
    { event: 'public_declaration', declarationId: newId() },
    { clock },
  );
  expect(gone.outcome).toBe('completed');
  expect(await notificationTypes(follower.id)).toEqual(['public_declaration']);

  await expectNoMarkerOutsideRows();
  expect(await notificationTargets()).not.toContain(marker().toLowerCase());
  expect(anyLineHolds(follower.email ?? marker())).toBe(false);
  expect(anyLineHolds(token.token)).toBe(false);
  expect(anyLineHolds('FixtureDatabaseError')).toBe(true);
}

/** A changed deadline for a declaration of a user with a marked address and push token. */
async function changedDeadlineScene(): Promise<{ notificationId: string; token: string }> {
  const db = getTestDb();
  const world = await deadlineWorld();
  const user = await insertUser(db);
  expect(user.email).toContain(marker());
  const token = await insertPushToken(db, { userId: user.id, timezone: 'America/Chicago' });
  expect(token.token).toContain(marker());
  const declaration = await insertDeclaration(db, { userId: user.id, officeId: world.officeId });
  const changed = await insertNotification(db, {
    userId: user.id,
    ...deadlineChangedRow({
      targetType: 'election',
      targetId: world.electionId,
      officeId: world.officeId,
      declarationId: declaration.id,
      bundleId: newId(),
      changes: [{ field: 'closes_on', old: '2027-03-30', new: DEADLINE_CLOSES_ON, formId: null }],
      utcDate: '2027-03-18',
    }),
  });
  return { notificationId: changed.id, token: token.token };
}

async function ticketRowCount(): Promise<number> {
  const rows = await getTestDb().execute<{ n: number }>(
    sql`select count(*)::int as n from push_tickets`,
    'objects',
  );
  return rows[0]?.n ?? 0;
}

async function notifyPushPaths(): Promise<void> {
  // 11:05 in Chicago: the device is awake.
  const clock = new FakeClock(DEADLINE_RUN_AT);
  const { notificationId, token } = await changedDeadlineScene();
  const payload = { kind: 'notification', notificationId, sessionIds: null } as const;
  const push = new FakePush();

  // Retry: the push service is down, so nothing is sent or recorded.
  push.failNext();
  const retried = await runJob(notifyPush, payload, { clock, push });
  expect(retried.outcome).toBe('failed');
  expect(push.messages).toEqual([]);
  expect(await ticketRowCount()).toBe(0);

  // Success: one message to the marked token; the ticket is stored by row and the receipts job
  // holds that row's id only.
  const done = await runJob(notifyPush, payload, { clock, push });
  expect(done.outcome).toBe('completed');
  expect(push.messages.map((message) => message.to)).toEqual([token]);
  expect(await ticketRowCount()).toBe(1);
  expect(await peekQueue('notify.push-receipts')).toHaveLength(1);

  // Permanent: a notification that is gone sends nothing and is not retried.
  const gone = await runJob(
    notifyPush,
    { kind: 'notification', notificationId: newId(), sessionIds: null },
    { clock, push },
  );
  expect(gone.outcome).toBe('completed');
  expect(push.messages).toHaveLength(1);

  await expectNoMarkerOutsideRows();
  expect(anyLineHolds(token)).toBe(false);
  expect(anyLineHolds(notificationId)).toBe(false);
}

async function notifyPushReceiptsPaths(): Promise<void> {
  const clock = new FakeClock(DEADLINE_RUN_AT);
  const { notificationId, token } = await changedDeadlineScene();
  const sent = await runJob(
    notifyPush,
    { kind: 'notification', notificationId, sessionIds: null },
    { clock },
  );
  expect(sent.outcome).toBe('completed');
  const [job] = await peekQueue('notify.push-receipts');
  const data = job?.data as Shared.JobPayload<'notify.push-receipts'>;
  expect(data.attempt).toBe(1);
  const push = new FakePush();

  // Retry: the push service is down, so the ticket row stays.
  push.failNext();
  const retried = await runJob(notifyPushReceipts, data, { clock, push });
  expect(retried.outcome).toBe('failed');
  expect(await ticketRowCount()).toBe(1);

  // Success: the receipt is read and the ticket row deleted.
  const done = await runJob(notifyPushReceipts, data, { clock, push });
  expect(done.outcome).toBe('completed');
  expect(await ticketRowCount()).toBe(0);

  // Permanent: rows already handled are skipped without a call or a retry.
  const queries = push.receiptQueries.length;
  const again = await runJob(notifyPushReceipts, data, { clock, push });
  expect(again.outcome).toBe('completed');
  expect(push.receiptQueries).toHaveLength(queries);

  await expectNoMarkerOutsideRows();
  expect(anyLineHolds(token)).toBe(false);
}

// A live photo post whose caption carries the marker, by an author whose address carries it, with
// its objects and its original in `media`.
async function markedPhotoPost(): Promise<{ postId: string; authorId: string; keys: string[] }> {
  const author = await insertUser(getTestDb());
  expect(author.email).toContain(marker());
  const post = await insertPost(getTestDb(), { authorId: author.id, status: 'live' });
  expect(post.caption).toContain(marker());
  const bytes = await solidJpeg(48, 48);
  const upload = await insertUpload(getTestDb(), {
    userId: author.id,
    purpose: 'post',
    kind: 'photo',
    declaredBytes: bytes.byteLength,
    consumedAt: BUNDLE_NOW,
  });
  await putTestObject('media', upload.key, bytes, 'image/jpeg');
  const media = await insertPostMedia(getTestDb(), {
    postId: post.id,
    uploadId: upload.id,
    withObject: true,
  });
  return {
    postId: post.id,
    authorId: author.id,
    keys: [upload.key, media.objectKey, media.thumbKey ?? ''],
  };
}

async function legalHoldPaths(): Promise<void> {
  const clock = new FakeClock(BUNDLE_NOW);
  const post = await markedPhotoPost();
  const admin = await insertUser(getTestDb(), { role: 'admin' });
  const payload = {
    holdId: newId(),
    reason: 'ncmec_report',
    targetType: 'post',
    targetId: post.postId,
    adminId: admin.id,
  } as const;

  // Retry: no legal bucket; nothing is touched.
  const retried = await runJob(legalHoldJob, payload, { clock, legal: null });
  expect(retried.outcome).toBe('failed');

  // Success: the marker reaches the hold's snapshot and nothing else.
  expect((await runJob(legalHoldJob, payload, { clock })).outcome).toBe('completed');
  const [snapshot] = await getTestDb().execute<{ text: string }>(
    sql`select user_snapshot::text as text from legal_holds where id = ${payload.holdId}::uuid`,
    'objects',
  );
  expect(snapshot?.text).toContain(marker());
  const [targets] = await getTestDb().execute<{ text: string }>(
    sql`select coalesce(string_agg(target::text, ' '), '') as text from admin_actions`,
    'objects',
  );
  expect(targets?.text).not.toContain(marker());
  expect(await peekQueue('replay.log')).toHaveLength(2);
  expect(await peekQueue('notify.event')).toHaveLength(1);
  expectNoMediaValueLogged({ id: post.authorId, email: null }, post.keys);
  await expectNoMarkerOutsideRows();

  // Permanent: a target type the job does not know is refused for good.
  const unknownType: Record<string, unknown> = {
    ...payload,
    holdId: newId(),
    targetType: 'conversation',
  };
  const refused = await runJob(legalHoldJob, unknownType as Shared.JobPayload<'legal.hold'>, {
    clock,
  });
  expect(refused.outcome).toBe('permanent');
  expect(anyLineHolds(marker())).toBe(false);

  await legalHoldMessagePaths();
}

async function legalDestroyPaths(): Promise<void> {
  const clock = new FakeClock(BUNDLE_NOW);
  const id = newId();
  const key = `holds/${id}/posts/${newId()}/${newId()}/1080.jpg`;
  await putTestObject('legal', key, await solidJpeg(16, 16), 'image/jpeg');
  await insertLegalHold(getTestDb(), {
    id,
    userSnapshot: { user: { email: `fixture.${marker()}@example.test` } },
    objectKeys: [key],
  });

  // Retry: the store cannot list the hold.
  const legal = await getTestBucket('legal');
  const retried = await runJob(
    legalDestroyJob,
    { holdId: id, adminId: newId() },
    { clock, legal: { client: legal.client, bucket: `${legal.bucket}_gone` } },
  );
  expect(retried.outcome).toBe('failed');

  // Success: the snapshot is cleared and the marker is in no log line.
  const result = await runJob(legalDestroyJob, { holdId: id, adminId: newId() }, { clock });
  expect(result.outcome).toBe('completed');
  const [row] = await getTestDb().execute<{ snapshot: unknown }>(
    sql`select user_snapshot as snapshot from legal_holds where id = ${id}::uuid`,
    'objects',
  );
  expect(row?.snapshot ?? null).toBeNull();
  expect(anyLineHolds(key)).toBe(false);
  await expectNoMarkerOutsideRows();
}

async function aiLedgerSyncPaths(): Promise<void> {
  const clock = new FakeClock(BUNDLE_NOW);
  await insertAiSpend(getTestDb(), { settled: true }, { now: BUNDLE_NOW });
  await insertAiSpend(getTestDb(), {}, { now: BUNDLE_NOW });
  await putTestObject(
    'data',
    `ai-ledger/${BUNDLE_NOW.toISOString().slice(0, 7)}/pipeline/fixture-run.json`,
    new TextEncoder().encode(JSON.stringify({ entries: [{ kind: 'settle', micro_usd: 10 }] })),
    'application/json',
  );

  // Retry: the ledger file cannot be written.
  const retried = await runJob(
    aiLedgerSyncJob,
    {},
    { clock, storage: { data: await missingDataBucket() } },
  );
  expect(retried.outcome).toBe('failed');

  // Success: no user text reaches the job.
  expect((await runJob(aiLedgerSyncJob, {}, { clock })).outcome).toBe('completed');
  await expectNoMarkerOutsideRows();
}

async function replayLogPaths(): Promise<void> {
  const clock = new FakeClock(BUNDLE_NOW);
  const user = await insertUser(getTestDb());
  expect(user.email).toContain(marker());
  const post = await insertPost(getTestDb(), { authorId: user.id });
  expect(post.caption).toContain(marker());
  const action = await insertAdminAction(getTestDb());
  const payloads = [
    { kind: 'user_suspended', targetId: user.id, adminActionId: action.id, reason: 'legal' },
    { kind: 'post_removed', targetId: post.id, adminActionId: action.id, reason: null },
    // A store signal under 13.
    {
      kind: 'user_suspended',
      targetId: user.id,
      adminActionId: null,
      reason: 'under_18',
      under13: true,
    },
  ] as const;

  // Retry: the replay object cannot be written.
  const backups = await getTestBucket('backups');
  const retried = await runJob(replayLogJob, payloads[1], {
    clock,
    storage: { backups: { client: backups.client, bucket: `${backups.bucket}_gone` } },
  });
  expect(retried.outcome).toBe('failed');

  // Success: neither the marker nor the user id in clear is logged or written.
  for (const payload of payloads) {
    expect((await runJob(replayLogJob, payload, { clock })).outcome).toBe('completed');
  }
  const keys = await listTestKeys('backups', 'replay/moderation/');
  expect(keys.length).toBeGreaterThanOrEqual(3);
  for (const key of keys) {
    const bytes = (await getTestObject('backups', key)) ?? new Uint8Array();
    const text = Buffer.from(bytes).toString('utf8');
    expect(text).not.toContain(user.id);
    expect(text).not.toContain(marker());
  }
  expect(anyLineHolds(user.id)).toBe(false);

  // Permanent: the admin action of the entry does not exist.
  const missing = await runJob(replayLogJob, { ...payloads[1], adminActionId: newId() }, { clock });
  expect(missing.outcome).toBe('permanent');
  await expectNoMarkerOutsideRows();
}

// Suggestions over authors whose posts carry the marker caption and whose handles are factory
// handles: the build stores ids and scores only, and logs counts.
async function suggestionsBuildPaths(): Promise<void> {
  const db = getTestDb();
  const office = await insertOffice(db, { title: `Fixture Office ${marker()}` });
  const viewer = await insertUser(db);
  await setUserDistricts(db, viewer.id, [office.districtId]);
  const session = await insertSessionRow(db, { userId: viewer.id });
  await db.execute(sql`update sessions set last_seen_at = now() where id = ${session.id}::uuid`);
  const author = await insertUser(db);
  for (let i = 0; i < 2; i += 1) {
    const post = await insertPost(db, { authorId: author.id });
    expect(post.caption).toContain(marker());
    await insertPostTag(db, { postId: post.id, targetType: 'office', targetId: office.id });
  }

  // Retry: a shutdown after the first batch fails the job for a retry.
  const controller = new AbortController();
  controller.abort();
  const stopped = await runJob(suggestionsBuildJob, {}, { signal: controller.signal });
  expect(stopped.outcome).toBe('failed');
  expect(stopped.error).toBeInstanceOf(RetryableJobError);

  // Success: the author is suggested, and no caption, handle or id reaches a log line or a job row.
  const done = await runJob(suggestionsBuildJob, {});
  expect(done.outcome).toBe('completed');
  const [stored] = await db.execute<{ n: number }>(
    sql`select count(*)::int as n from suggestions
        where user_id = ${viewer.id}::uuid and target_id = ${author.id}::uuid`,
    'objects',
  );
  expect(stored?.n).toBe(1);

  // Permanent: a payload that is not empty.
  const extra: Record<string, unknown> = { x: 1 };
  const refused = await runJob(suggestionsBuildJob, extra as Record<string, never>);
  expect(refused.outcome).toBe('permanent');

  await expectNoMarkerOutsideRows();
  const handles = [author.handle, viewer.handle].filter((handle) => handle !== null);
  for (const value of [viewer.id, author.id, ...handles]) {
    expect(anyLineHolds(value), value).toBe(false);
  }
}

// A personalised user whose email, handle, name and post caption carry the marker, with one logged
// feature row and its impression. The handle holds the marker's hex digits: handles are lower case
// and at most 20 characters.
async function mlExportPaths(): Promise<void> {
  const db = getTestDb();
  const user = await insertUser(db, {
    handle: `m.${marker().slice('PRIVMARK'.length)}`,
    name: `Fixture ${marker()}`,
  });
  expect(user.email).toContain(marker());
  const post = await insertPost(db, { authorId: user.id });
  expect(post.caption).toContain(marker());
  const snapshotAt = new Date(Date.now() - 2 * 24 * HOUR_MS);
  const snapshotId = newId();
  await insertFeedFeature(db, {
    snapshotId,
    itemKey: postItemKey(post.id),
    userId: user.id,
    createdAt: snapshotAt,
  });
  await insertFeedEvent(db, {
    userId: user.id,
    snapshotId,
    itemKey: postItemKey(post.id),
    cardType: 'post',
    createdAt: new Date(snapshotAt.getTime() + 60_000),
  });

  // Retry: the data bucket does not exist, so the first upload throws.
  const retried = await runJob(mlExportJob, {}, { storage: { data: await missingDataBucket() } });
  expect(retried.outcome).toBe('failed');

  // Success: one feed line; the logs carry counts only.
  const done = await runJob(mlExportJob, {});
  expect(done.outcome).toBe('completed');
  const line = captureLogs().lines.find((entry) => entry.parsed.event === 'ml.export.done');
  expect(line?.parsed.feedRows).toBe(1);

  await expectNoMarkerOutsideRows();
  for (const value of [user.id, user.handle ?? marker(), user.email ?? marker(), snapshotId]) {
    expect(anyLineHolds(value), value).toBe(false);
  }
  expect(anyLineHolds(postItemKey(post.id))).toBe(false);
}

// A valid fixture model registered from the data bucket; its object keys and its trees reach no
// log line.
async function modelsPollPaths(): Promise<void> {
  const version = '20270104-aaaaaaa';
  const prefix = `models/feed_engage/${version}/`;
  const files = [
    ['model.json', feedModelFixture('feed_engage', version)],
    ['metrics.json', metricsFixture('feed_engage', version)],
    ['parity.json', feedParityFixture('feed_engage', version)],
  ] as const;
  for (const [file, value] of files) {
    await putTestObject(
      'data',
      `${prefix}${file}`,
      new TextEncoder().encode(JSON.stringify(value)),
      'application/json',
    );
  }

  // Retry: the data bucket does not exist, so the listing throws.
  const retried = await runJob(modelsPollJob, {}, { storage: { data: await missingDataBucket() } });
  expect(retried.outcome).toBe('failed');

  // Success: one candidate row; the logs carry the name, the version and counts only.
  const done = await runJob(modelsPollJob, {});
  expect(done.outcome).toBe('completed');
  const registered = await getTestDb().execute<{ n: number }>(
    sql`select count(*)::int as n from model_versions
        where name = 'feed_engage' and version = ${version} and status = 'candidate'`,
    'objects',
  );
  expect(registered[0]?.n).toBe(1);

  await expectNoMarkerOutsideRows();
  for (const text of [prefix, 'leaf_value', 'valid_auc', 'parity-v1']) {
    expect(anyLineHolds(text), text).toBe(false);
  }
}

// The message scenes of the loop (TEST-message-privacy): every message row carries a marked body,
// the factory's `Fixture message <marker>`, and its sender's address carries the marker too.

const MESSAGE_DAY = '2027-03-02T18:00:00.000Z'; // 12:00 in Chicago
const MINUTE = 60_000;

/** Reads a message body raw (this is a test file) and answers whether it holds the marker. */
async function messageBodyHoldsMarker(messageId: string): Promise<boolean> {
  const [row] = await getTestDb().execute<{ body: string | null }>(
    sql`select body from messages where id = ${messageId}::uuid`,
    'objects',
  );
  return (row?.body ?? '').includes(marker());
}

type MarkedConversation = {
  sender: Awaited<ReturnType<typeof insertUser>>;
  recipient: Awaited<ReturnType<typeof insertUser>>;
  conversationId: string;
  messageId: string;
};

/** An active conversation with one marked text message from its sender. */
async function markedConversation(): Promise<MarkedConversation> {
  const db = getTestDb();
  const sender = await insertUser(db);
  const recipient = await insertUser(db);
  expect(sender.email).toContain(marker());
  const conversation = await insertConversation(db, { users: [sender.id, recipient.id] });
  const message = await insertMessage(db, { conversationId: conversation.id, senderId: sender.id });
  expect(message.body).toContain(marker());
  return { sender, recipient, conversationId: conversation.id, messageId: message.id };
}

/** A processing photo of the scene's sender, with a marked caption and its original stored. */
async function processingMessagePhoto(
  clock: FakeClock,
  scene: MarkedConversation,
  bytes: Uint8Array,
): Promise<{ messageId: string; keys: string[] }> {
  const db = getTestDb();
  const at = new Date(clock.now().getTime() - 4_000);
  const upload = await insertUpload(db, {
    userId: scene.sender.id,
    purpose: 'message',
    kind: 'photo',
    contentType: 'image/jpeg',
    declaredBytes: bytes.byteLength,
    consumedAt: at,
  });
  const message = await insertMessage(db, {
    conversationId: scene.conversationId,
    senderId: scene.sender.id,
    photo: true,
    status: 'processing',
    uploadId: upload.id,
    body: `Fixture caption ${marker()}`,
    createdAt: at,
  });
  await putTestObject('media', upload.key, bytes, 'image/jpeg');
  const keys = messageMediaKeys(scene.conversationId, message.id);
  return { messageId: message.id, keys: [upload.key, keys.full, keys.thumb] };
}

/** media.process.image for a message photo: delivered, retried in an outage, refused for good. */
async function mediaProcessMessagePaths(ai: FakeAi): Promise<void> {
  const clock = new FakeClock();
  const scene = await markedConversation();
  const classifier = new FakeClassifier();
  classifier.setDefault({ nsfw: 0.05, nsfl: 0.05 });

  const passed = await processingMessagePhoto(clock, scene, await solidJpeg(800, 600));
  const done = await runJob(
    mediaProcessImage,
    { target: 'message', messageId: passed.messageId },
    { clock, classifier, ai },
  );
  expect(done.outcome).toBe('completed');
  expect(done.ai).toBe(ai);
  const waiting = await processingMessagePhoto(clock, scene, await solidJpeg(800, 600));
  const retried = await runJob(
    mediaProcessImage,
    { target: 'message', messageId: waiting.messageId },
    { clock, classifier, ai, media: await unreachableMediaBucket() },
  );
  expect(retried.outcome).toBe('failed');
  const broken = await processingMessagePhoto(clock, scene, truncated(await solidJpeg(800, 600)));
  const refused = await runJob(
    mediaProcessImage,
    { target: 'message', messageId: broken.messageId },
    { clock, classifier, ai },
  );
  expect(refused.outcome).toBe('completed');
  const statuses = await getTestDb().execute<{ id: string; status: string }>(
    sql`select id::text as id, status from messages
        where id = any(${sql.param([passed.messageId, broken.messageId])}::uuid[])`,
    'objects',
  );
  expect(new Map(statuses.map((row) => [row.id, row.status]))).toEqual(
    new Map([
      [passed.messageId, 'sent'],
      [broken.messageId, 'blocked'],
    ]),
  );
  expectNoMediaValueLogged(
    scene.sender,
    [passed, waiting, broken].flatMap((p) => p.keys),
  );
  await expectNoMarkerOutsideRows();
}

/** notify.push for a message: retried while the service is down, sent, a gone message skipped. */
async function notifyPushMessagePaths(ai: FakeAi): Promise<void> {
  const clock = new FakeClock(MESSAGE_DAY);
  const scene = await markedConversation();
  const device = await insertPushToken(getTestDb(), {
    userId: scene.recipient.id,
    timezone: 'America/Chicago',
  });
  const payload = {
    kind: 'message',
    messageId: scene.messageId,
    recipientId: scene.recipient.id,
    sessionIds: null,
  } as const;
  const push = new FakePush();

  push.failNext();
  const retried = await runJob(notifyPush, payload, { clock, push, ai });
  expect(retried.outcome).toBe('failed');
  expect(push.messages).toEqual([]);

  // The push carries the preview by design; nothing else does.
  const done = await runJob(notifyPush, payload, { clock, push, ai });
  expect(done.outcome).toBe('completed');
  expect(push.messages.map((message) => message.to)).toEqual([device.token]);
  expect(push.messages[0]?.body).toContain(marker());

  const gone = await runJob(notifyPush, { ...payload, messageId: newId() }, { clock, push, ai });
  expect(gone.outcome).toBe('completed');
  expect(push.messages).toHaveLength(1);

  await expectNoMarkerOutsideRows();
  expect(anyLineHolds(device.token)).toBe(false);
  expect(anyLineHolds(scene.messageId)).toBe(false);
}

/** legal.hold of a message: retried with no legal bucket, then the text reaches the snapshot only. */
async function legalHoldMessagePaths(ai: FakeAi | null = null): Promise<string> {
  const clock = new FakeClock(BUNDLE_NOW);
  const scene = await markedConversation();
  const admin = await insertUser(getTestDb(), { role: 'admin' });
  const payload = {
    holdId: newId(),
    reason: 'ncmec_report',
    targetType: 'message',
    targetId: scene.messageId,
    adminId: admin.id,
  } as const;

  const retried = await runJob(legalHoldJob, payload, { clock, legal: null, ai });
  expect(retried.outcome).toBe('failed');
  expect((await runJob(legalHoldJob, payload, { clock, ai })).outcome).toBe('completed');
  const [snapshot] = await getTestDb().execute<{ text: string }>(
    sql`select user_snapshot::text as text from legal_holds where id = ${payload.holdId}::uuid`,
    'objects',
  );
  expect(snapshot?.text).toContain(marker());
  const [targets] = await getTestDb().execute<{ text: string }>(
    sql`select coalesce(string_agg(target::text, ' '), '') as text from admin_actions`,
    'objects',
  );
  expect(targets?.text).not.toContain(marker());
  expect(anyLineHolds(scene.sender.id)).toBe(false);
  await expectNoMarkerOutsideRows();
  return payload.holdId;
}

/** cleanup.retention over a message removed 15 days ago: its text is cleared and never logged. */
async function cleanupRetentionMessagePaths(ai: FakeAi | null = null): Promise<void> {
  const clock = new FakeClock();
  const scene = await markedConversation();
  const removedAt = new Date(clock.now().getTime() - 15 * 24 * HOUR_MS);
  const removed = await insertMessage(getTestDb(), {
    conversationId: scene.conversationId,
    senderId: scene.sender.id,
    createdAt: new Date(removedAt.getTime() - HOUR_MS),
    deletedAt: removedAt,
  });
  expect(await messageBodyHoldsMarker(removed.id)).toBe(true);

  // Retry: a removed photo waits too, and the media bucket cannot be reached.
  const photo = await insertMessage(getTestDb(), {
    conversationId: scene.conversationId,
    senderId: scene.sender.id,
    photo: true,
    withObjects: true,
    createdAt: new Date(removedAt.getTime() - HOUR_MS),
    deletedAt: removedAt,
  });
  const retried = await runJob(
    cleanupRetention,
    { scope: 'nightly' },
    { clock, ai, media: await unreachableMediaBucket() },
  );
  expect(retried.outcome).toBe('failed');

  const done = await runJob(cleanupRetention, { scope: 'nightly' }, { clock, ai });
  expect(done.outcome).toBe('completed');
  expect(await messageBodyHoldsMarker(removed.id)).toBe(false);
  expect(await messageBodyHoldsMarker(scene.messageId)).toBe(true);
  expect(anyLineHolds(photo.mediaKey ?? 'messages/')).toBe(false);
  expect(anyLineHolds('messages/')).toBe(false);
  await expectNoMarkerOutsideRows();
}

/** moderate.sweep over a message photo stuck in processing, with a marked caption. */
async function moderateSweepMessagePaths(ai: FakeAi | null = null): Promise<void> {
  const clock = new FakeClock();
  const scene = await markedConversation();
  const stuck = await insertMessage(getTestDb(), {
    conversationId: scene.conversationId,
    senderId: scene.sender.id,
    photo: true,
    status: 'processing',
    body: `Fixture caption ${marker()}`,
    createdAt: new Date(clock.now().getTime() - 31 * MINUTE),
  });
  const done = await runJob(moderateSweep, {}, { clock, ai });
  expect(done.outcome).toBe('completed');
  const [row] = await getTestDb().execute<{ status: string }>(
    sql`select status from messages where id = ${stuck.id}::uuid`,
    'objects',
  );
  expect(row?.status).toBe('blocked');
  expect(anyLineHolds(scene.sender.id)).toBe(false);
  await expectNoMarkerOutsideRows();
}

/** Every object key of the four test buckets whose bytes hold the marker. */
async function markedObjects(): Promise<string[]> {
  const found: string[] = [];
  for (const kind of ['media', 'data', 'legal', 'backups'] as const) {
    await getTestBucket(kind);
    for (const key of await listTestKeys(kind, '')) {
      const bytes = await getTestObject(kind, key);
      if (bytes !== null && Buffer.from(bytes).toString('utf8').includes(marker())) {
        found.push(`${kind}:${key}`);
      }
    }
  }
  return found.sort();
}

// An office whose title and a person whose name carry the marker; the sitemap lists their pages
// and its log line carries counts only.
async function sitemapBuildPaths(): Promise<void> {
  const db = getTestDb();
  const office = await insertOffice(db, { title: `Fixture Office ${marker()}` });
  const election = await insertElection(db, { officeId: office.id });
  const person = await insertPerson(db, { name: `Fixture ${marker()}` });
  await insertCandidacy(db, { personId: person.id, electionId: election.id });

  // Retry: the media bucket does not exist, so the first part's upload throws.
  const media = await getTestBucket('media');
  const retried = await runJob(
    sitemapBuild,
    {},
    { media: { client: media.client, bucket: `${media.bucket}_gone` } },
  );
  expect(retried.outcome).toBe('failed');

  // Success: both pages are listed; the log line carries counts only.
  const done = await runJob(sitemapBuild, {});
  expect(done.outcome).toBe('completed');
  const line = captureLogs().lines.find((entry) => entry.parsed.event === 'sitemap.built');
  expect(line?.parsed.offices).toBe(1);
  expect(line?.parsed.people).toBe(1);

  // Permanent: a payload that is not empty.
  const extra: Record<string, unknown> = { x: 1 };
  const refused = await runJob(sitemapBuild, extra as Record<string, never>);
  expect(refused.outcome).toBe('permanent');

  await expectNoMarkerOutsideRows();
  for (const value of [office.id, office.slug, person.id, person.slug]) {
    expect(anyLineHolds(value), value).toBe(false);
  }
}

const QUEUE_PRIVACY: { readonly [N in JobName]: QueuePrivacy } = {
  'ops.dead': { covered: true, run: deadLetterPaths },
  'ops.alert': { covered: true, run: opsAlertPaths },
  'ops.heartbeat': { covered: false, reason: EMPTY_PAYLOAD },
  'backup.check': { covered: false, reason: EMPTY_PAYLOAD },
  'db.connections-check': { covered: false, reason: EMPTY_PAYLOAD },
  'cost.check': { covered: false, reason: EMPTY_PAYLOAD },
  'account.delete': { covered: true, run: () => accountDeletePaths() },
  'account.export': { covered: true, run: () => accountExportPaths() },
  'cleanup.retention': {
    covered: true,
    run: async () => {
      await cleanupRetentionPaths();
      await cleanupRetentionMessagePaths();
    },
    noPermanentPath: "a rule's failure is always retried; no rule has a permanent failure",
  },
  'uploads.cleanup': {
    covered: true,
    run: uploadsCleanupPaths,
    noPermanentPath: 'no permanent failure: a missing object or row is already clean',
  },
  'media.process.image': {
    covered: true,
    run: async () => {
      await mediaProcessImagePaths();
      await mediaProcessMessagePaths(new FakeAi());
    },
  },
  'notify.email': { covered: true, run: notifyEmailPaths },
  'bundle.poll': {
    covered: true,
    run: bundlePollPaths,
    noPermanentPath: 'a missing or invalid pointer is treated as absent; nothing fails for good',
  },
  'bundle.load': { covered: true, run: bundleLoadPaths },
  'bundle.revert': { covered: true, run: bundleRevertPaths },
  'score.issues': {
    covered: true,
    run: scoreIssuesPaths,
    noPermanentPath: 'a failure is a database error, which is retried; no permanent path',
  },
  'db.size-check': {
    covered: true,
    run: dbSizeCheckPaths,
    noPermanentPath: 'the payload is empty and a failed read is always retried',
  },
  'field-reports.export': {
    covered: true,
    run: fieldReportsExportPaths,
    noPermanentPath: 'the payload is empty; a failed read or write is always retried',
  },
  'score.offices': {
    covered: true,
    run: scoreOfficesPaths,
    noPermanentPath:
      'a failure is a database error or a shutdown, which is retried; no permanent path',
  },
  'tiles.prewarm': {
    covered: true,
    run: tilesPrewarmPaths,
    noPermanentPath: 'every failure of the pre-warm is retried; it has no permanent failure',
  },
  'places.overlaps': {
    covered: false,
    reason: `${EMPTY_PAYLOAD}; it reads district boundaries only`,
  },
  'zip-shares.load': {
    covered: false,
    reason: `${EMPTY_PAYLOAD}; it reads a file of public map figures only`,
  },
  'bundle.keep': {
    covered: false,
    reason: `${EMPTY_PAYLOAD}; it copies files of public civic data inside the bucket`,
  },
  'notify.event': { covered: true, run: notifyEventPaths },
  'notify.push': {
    covered: true,
    run: async () => {
      await notifyPushPaths();
      await notifyPushMessagePaths(new FakeAi());
    },
  },
  'notify.push-receipts': { covered: true, run: notifyPushReceiptsPaths },
  'notify.deadlines': {
    covered: true,
    run: notifyDeadlinesPaths,
    noPermanentPath: 'a scheduled scan has no subject that can vanish',
  },
  'media.process.video': {
    covered: true,
    run: mediaProcessVideoPaths,
    noSuccessPath:
      "the success path needs the image's ffmpeg and runs in process-video.media.test.ts, whose case `no marker reaches the logs` covers it",
  },
  'moderate.text': {
    covered: true,
    run: moderateTextPaths,
    noPermanentPath: 'a gone or settled item is skipped; every other failure is retried',
  },
  'moderate.release': {
    covered: true,
    run: moderateReleasePaths,
    noPermanentPath: 'a gone or settled item is left alone; a database error is retried',
  },
  'moderate.photo': { covered: true, run: moderatePhotoPaths },
  'moderate.sweep': {
    covered: true,
    run: async () => {
      await moderateSweepPaths();
      await moderateSweepMessagePaths();
    },
    noPermanentPath: 'a scheduled scan has no subject that can vanish',
  },
  'legal.hold': { covered: true, run: legalHoldPaths },
  'legal.destroy': {
    covered: true,
    run: legalDestroyPaths,
    noPermanentPath: 'the job throws no PermanentJobError: a hold that is not active returns',
  },
  'reports.sla': {
    covered: true,
    run: reportsSlaPaths,
    noPermanentPath: 'a scheduled scan has no subject that can vanish; a failed send is retried',
  },
  'ai.ledger-sync': {
    covered: true,
    run: aiLedgerSyncPaths,
    noPermanentPath:
      'the job throws no PermanentJobError: a run file that fails to parse is skipped and counted',
  },
  'replay.log': { covered: true, run: replayLogPaths },
  'suggestions.build': { covered: true, run: suggestionsBuildPaths },
  'affinity.decay': {
    covered: false,
    reason: `${EMPTY_PAYLOAD}; it reads weights and ids only`,
  },
  'ml.export': {
    covered: true,
    run: mlExportPaths,
    noPermanentPath: 'the payload is empty; every failure is retried (J-ml.export)',
  },
  'models.poll': {
    covered: true,
    run: modelsPollPaths,
    noPermanentPath: 'a refused model is an outcome written to rejected.json, not a job failure',
  },
  'partitions.ensure': {
    covered: false,
    reason: `${EMPTY_PAYLOAD}; it touches partition metadata only`,
  },
  'filings.poll': {
    covered: false,
    reason: `${EMPTY_PAYLOAD}; it reads the filings pointer only`,
  },
  'filings.match': {
    covered: false,
    reason:
      'reads public filing rows of a bundle; its log lines carry ids and counts only, and the core logs counts and enum values only',
  },
  'sitemap.build': { covered: true, run: sitemapBuildPaths },
  'money.poll': {
    covered: false,
    reason: `${EMPTY_PAYLOAD}; it reads the money pointer and bundle rows only`,
  },
  'money.load': {
    covered: false,
    reason:
      'reads public filing rows of a bundle; its log lines carry ids and counts only, and the core logs nothing',
  },
  'record-reports.export': { covered: true, run: recordReportsExportPaths },
  'record-overrides.export': { covered: true, run: recordOverridesExportPaths },
  'record-reports.sla': {
    covered: true,
    run: recordReportsSlaPaths,
    noPermanentPath: 'a scheduled scan has no subject that can vanish; a failed send is retried',
  },
  'data-ops.ingest': {
    covered: true,
    run: dataOpsIngestPaths,
    noPermanentPath: 'an invalid file is skipped and logged by its key; a store error is retried',
  },
  'data-ops.save-copy': {
    covered: true,
    run: dataOpsSaveCopyPaths,
    noPermanentPath:
      'an upload that cannot be copied is marked failed and the job completes; a store error is retried',
  },
  'data-ops.digest': {
    covered: true,
    run: dataOpsDigestPaths,
    noPermanentPath: 'a scheduled scan has no subject that can vanish; a failed send is retried',
  },
  'data-engine.sync': {
    covered: false,
    reason: `${EMPTY_PAYLOAD}; it reads and writes the engine's switch and report, which hold job names, counts and times`,
  },
  'records.poll': {
    covered: false,
    reason: `${EMPTY_PAYLOAD}; it reads the records pointer and bundle rows only`,
  },
  'records.load': {
    covered: false,
    reason:
      'reads public vote rows of a bundle; its log lines carry ids and counts only, and the core logs nothing',
  },
  'record-notices.send': {
    covered: false,
    reason:
      'idle unless an admin starts a run; its own suite puts the marker in every address of the private list and scans the logs, the job table and record_notices',
  },
  'rooms.sweep-joins': {
    covered: false,
    reason: `${EMPTY_PAYLOAD}; its one log line carries counts only, and its own suite looks for the ids of the accounts and offices in the logs`,
  },
  'rooms.reconcile': {
    covered: false,
    reason: `${EMPTY_PAYLOAD}; it counts members, and its one log line carries a count only`,
  },
  'activity.read': {
    covered: false,
    reason: `${EMPTY_PAYLOAD}; it reads the changes of a load to candidacies, and its one log line carries counts only`,
  },
  'notify.walk': {
    covered: false,
    reason:
      'its payload names a candidacy or a load, an office or a person and a time, and no follower; its own suites look for the ids of the followers in the logs and the job table',
  },
  'rooms.fill': {
    covered: false,
    reason: `${EMPTY_PAYLOAD}; its log lines carry a count and whether there is more`,
  },
  'media.process.file': {
    covered: false,
    reason:
      'its payload is ids and the name of a word list; its own suite looks for the name, the words, the hash and the keys of a file in the logs, the other jobs and the events',
  },
  'keylog.run': {
    covered: false,
    reason: `${EMPTY_PAYLOAD}; its log lines and alerts carry counts and fixed words, and its own suite looks for the ids and handles of the accounts in the logs and the job table`,
  },
  'rooms.refresh-author': {
    covered: false,
    reason:
      'its payload is one user id; it reads ids of rooms, and its one log line carries a count only',
  },
};

async function runCovered(name: JobName): Promise<void> {
  const row = QUEUE_PRIVACY[name];
  expect(row.covered).toBe(true);
  if (row.covered) {
    await row.run();
  }
}

describe('worker privacy', () => {
  it('every queue is covered or listed with a reason', () => {
    expect(Object.keys(QUEUE_PRIVACY).sort()).toEqual([...JOB_NAMES].sort());
    for (const definition of QUEUE_REGISTRY) {
      expect(Object.keys(QUEUE_PRIVACY)).toContain(definition.name);
    }
    for (const row of Object.values(QUEUE_PRIVACY)) {
      if (!row.covered) {
        expect(row.reason.trim().length).toBeGreaterThan(0);
      } else {
        for (const note of [row.noPermanentPath, row.noSuccessPath]) {
          if (note !== undefined) {
            expect(note.trim().length).toBeGreaterThan(0);
          }
        }
      }
    }
  });

  it('dead letters reach the admin without their content', async () => {
    await runCovered('ops.dead');
  });

  it('ops alerts carry only their values', async () => {
    await runCovered('ops.alert');
  });

  it('user emails never log the address', async () => {
    await runCovered('notify.email');
  });

  it('account deletion never logs the account', async () => {
    await runCovered('account.delete');
  });

  it('account export never logs the account', async () => {
    await runCovered('account.export');
  });

  it('photo processing never logs the user, a caption or an object key', async () => {
    await runCovered('media.process.image');
  });

  it('video processing never logs the user, a caption or an object key', async () => {
    await runCovered('media.process.video');
  });

  it('text screening never logs a caption, a comment, a bio or the author', async () => {
    await runCovered('moderate.text');
  });

  it('the screening release never logs the text', async () => {
    await runCovered('moderate.release');
  });

  it('the photo second look never logs the uploader, a caption or an object key', async () => {
    await runCovered('moderate.photo');
  });

  it('the moderation sweep never logs the text it settles', async () => {
    await runCovered('moderate.sweep');
  });

  it('upload cleanup never logs the user or an object key', async () => {
    await runCovered('uploads.cleanup');
  });

  it('retention never logs a user or an object key', async () => {
    await runCovered('cleanup.retention');
  });

  it('bundle loads never log a bundle row', async () => {
    await runCovered('bundle.load');
  });

  it('bundle polls never log a bundle row', async () => {
    await runCovered('bundle.poll');
  });

  it('bundle reverts never log a bundle row or the admin', async () => {
    await runCovered('bundle.revert');
  });

  it('issue scoring never logs a bundle row', async () => {
    await runCovered('score.issues');
  });

  it('field-report exports carry no user and no message', async () => {
    await runCovered('field-reports.export');
  });

  it('record report exports carry no reporter and no note', async () => {
    await runCovered('record-reports.export');
  });

  it('record override exports carry no admin and no note', async () => {
    await runCovered('record-overrides.export');
  });

  it('no file names in logs: the data ingest', async () => {
    await runCovered('data-ops.ingest');
  });

  it('no file names in logs: the copy of an owner upload', async () => {
    await runCovered('data-ops.save-copy');
  });

  it('no file names in logs: the data digest', async () => {
    await runCovered('data-ops.digest');
  });

  it('the moderation clock names requests by id and sends counts only', async () => {
    await runCovered('reports.sla');
  });

  it('legal holds never log the caption, the author or a key', async () => {
    await runCovered('legal.hold');
  });

  it('the destroy of a hold never logs its snapshot or a key', async () => {
    await runCovered('legal.destroy');
  });

  it('the AI ledger sync carries no user text', async () => {
    await runCovered('ai.ledger-sync');
  });

  it('the replay log never holds a user id in clear', async () => {
    await runCovered('replay.log');
  });

  it('the dispute clock names reports by id only', async () => {
    await runCovered('record-reports.sla');
  });

  itWithFeedOpen('the suggestions build never logs a caption, a handle or a user', async () => {
    await runCovered('suggestions.build');
  });

  it('the training export never logs a user, a caption or an item', async () => {
    await runCovered('ml.export');
  });

  it('the sitemap build never logs an office title or a person name', async () => {
    await runCovered('sitemap.build');
  });

  // TEST-message-privacy's worker cases (D-288, INV-07).
  it('the AI never sees a message', async () => {
    const ai = new FakeAi({ defaultOutcome: 'allow' });
    const paths: Array<[string, () => Promise<unknown>]> = [
      ['media.process.image', () => mediaProcessMessagePaths(ai)],
      ['notify.push', () => notifyPushMessagePaths(ai)],
      ['legal.hold', () => legalHoldMessagePaths(ai)],
      ['cleanup.retention', () => cleanupRetentionMessagePaths(ai)],
      ['moderate.sweep', () => moderateSweepMessagePaths(ai)],
      ['account.export', () => accountExportPaths(ai)],
      ['account.delete', () => accountDeletePaths(ai)],
    ];
    for (const [name, run] of paths) {
      await run();
      expect(ai.screenRequests, name).toEqual([]);
    }
    // Positive control: the same fake records a screen when a job asks for one.
    const author = await insertUser(getTestDb(), {
      createdAt: new Date(Date.now() - 24 * HOUR_MS),
    });
    const post = await insertPost(getTestDb(), {
      authorId: author.id,
      status: 'processing',
      caption: `Fixture caption ${marker()}`,
    });
    const screened = await runJob(
      moderateText,
      { kind: 'caption', targetId: post.id, reason: 'new_account' },
      { ai },
    );
    expect(screened.outcome).toBe('completed');
    expect(ai.screenRequests).toHaveLength(1);
  });

  it('exports and reports are the only copies (export)', async () => {
    // Objects earlier cases of this file left are not this case's.
    await resetStorage();
    // The message paths of the loop write no object that holds the text.
    await mediaProcessMessagePaths(new FakeAi());
    await notifyPushMessagePaths(new FakeAi());
    const holdId = await legalHoldMessagePaths();
    await cleanupRetentionMessagePaths();
    await moderateSweepMessagePaths();
    expect(await markedObjects()).toEqual([]);
    // The hold's snapshot is the one other copy, a row D-281 requires.
    const [hold] = await getTestDb().execute<{ text: string }>(
      sql`select user_snapshot::text as text from legal_holds where id = ${holdId}::uuid`,
      'objects',
    );
    expect(hold?.text.includes(`Fixture message ${marker()}`)).toBe(true);

    // J-account.export for a member: its file holds the text and is the only object that does.
    const scene = await markedConversation();
    const ready = await insertDataExport(getTestDb(), {
      userId: scene.recipient.id,
      status: 'queued',
    });
    expect((await runJob(accountExport, { exportId: ready.id })).outcome).toBe('completed');
    const [row] = await getTestDb()
      .select({ objectKey: dataExports.objectKey })
      .from(dataExports)
      .where(eq(dataExports.id, ready.id));
    const key = row?.objectKey ?? '';
    expect(key).not.toBe('');
    const file = await getTestObject('media', key);
    expect(Buffer.from(file ?? new Uint8Array()).toString('utf8')).toContain(
      `Fixture message ${marker()}`,
    );
    expect(await markedObjects()).toEqual([`media:${key}`]);
  });

  it('deferred pushes', async () => {
    const db = getTestDb();
    const evening = '2027-03-03T04:00:00.000Z'; // 22:00 in Chicago
    const morning = '2027-03-03T14:00:00.000Z'; // 08:00 in Chicago
    /** B's two messages to A in their active conversation, and A's device in Chicago. */
    const deferredScene = async () => {
      const a = await insertUser(db);
      const b = await insertUser(db);
      const conversation = await insertConversation(db, { users: [b.id, a.id] });
      const older = await insertMessage(db, {
        conversationId: conversation.id,
        senderId: b.id,
        createdAt: new Date('2027-03-03T03:58:00.000Z'),
      });
      const newer = await insertMessage(db, {
        conversationId: conversation.id,
        senderId: b.id,
        body: `Fixture newer ${marker()}`,
        createdAt: new Date('2027-03-03T03:59:00.000Z'),
      });
      const device = await insertPushToken(db, { userId: a.id, timezone: 'America/Chicago' });
      const payload = (messageId: string, sessionIds: string[] | null = null) =>
        ({ kind: 'message', messageId, recipientId: a.id, sessionIds }) as const;
      return { a, b, older, newer, device, payload };
    };
    const run = async (
      payload: Shared.JobPayload<'notify.push'>,
      at: string,
      push: FakePush,
    ): Promise<void> => {
      const result = await runJob(notifyPush, payload, { clock: new FakeClock(at), push });
      expect(result.outcome, String(result.error)).toBe('completed');
    };
    /** Runs both messages' jobs at 22:00 and answers the deferred payloads, oldest first. */
    const deferBoth = async (
      s: Awaited<ReturnType<typeof deferredScene>>,
    ): Promise<[Shared.JobPayload<'notify.push'>, Shared.JobPayload<'notify.push'>]> => {
      const evenings = new FakePush();
      for (const message of [s.older, s.newer]) {
        await run(s.payload(message.id), evening, evenings);
      }
      expect(evenings.messages).toEqual([]);
      const deferred = (await peekQueue('notify.push')).filter((job) =>
        JSON.stringify(job.data).includes(s.a.id),
      );
      expect(
        deferred.map((job) => ({ data: job.data, startAfter: job.startAfter.toISOString() })),
      ).toEqual([
        { data: s.payload(s.older.id, [s.device.sessionId]), startAfter: morning },
        { data: s.payload(s.newer.id, [s.device.sessionId]), startAfter: morning },
      ]);
      return [
        s.payload(s.older.id, [s.device.sessionId]),
        s.payload(s.newer.id, [s.device.sessionId]),
      ];
    };

    // At 08:00 only the newest unread message from B is pushed, titled with B's handle.
    const first = await deferredScene();
    const [olderJob, newerJob] = await deferBoth(first);
    const mornings = new FakePush();
    await run(olderJob, morning, mornings);
    expect(mornings.messages).toEqual([]);
    await run(newerJob, morning, mornings);
    expect(mornings.messages.map((message) => [message.title, message.body])).toEqual([
      [`@${first.b.handle ?? ''}`, `Fixture newer ${marker()}`],
    ]);

    // With B suspended before 08:00, neither sends.
    const second = await deferredScene();
    const deferred = await deferBoth(second);
    await db
      .update(users)
      .set({ status: 'suspended', suspendedAt: new Date(evening), suspendedReason: 'other' })
      .where(eq(users.id, second.b.id));
    const suspended = new FakePush();
    for (const payload of deferred) {
      await run(payload, morning, suspended);
    }
    expect(suspended.messages).toEqual([]);
  });

  it('model registration never logs an object key or a model', async () => {
    await runCovered('models.poll');
  });

  it('the size alert carries only its size', async () => {
    await runCovered('db.size-check');
  });

  it('office scoring never logs an office or its text', async () => {
    await runCovered('score.offices');
  });

  it('the tile pre-warm never logs a tile key', async () => {
    await runCovered('tiles.prewarm');
  });

  it('notification events never log a follower or a declarer', async () => {
    await runCovered('notify.event');
  });

  it('pushes never log a token or a notification', async () => {
    await runCovered('notify.push');
  });

  it('push receipts never log a token', async () => {
    await runCovered('notify.push-receipts');
  });

  it('the deadline reminders never log a declarer or a plan', async () => {
    await runCovered('notify.deadlines');
  });

  it('ballot line and plan state are private', async () => {
    brand.postalAddress = FIXTURE_POSTAL_ADDRESS;
    const lowered = marker().toLowerCase();
    const clock = new FakeClock(DEADLINE_RUN_AT);
    // A private declaration on the primary of the marked party, its name kept out of alerts.
    const world = await deadlineWorld(lowered);
    const user = await insertUser(getTestDb(), { notificationSettings: REMINDER_EMAIL_ON });
    await insertPushToken(getTestDb(), { userId: user.id, timezone: 'America/Chicago' });
    const declaration = await insertDeclaration(getTestDb(), {
      userId: user.id,
      officeId: world.officeId,
      ballotLine: `party:${lowered}`,
      planState: { steps: { [lowered]: { done: true, done_at: DEADLINE_RUN_AT } } },
      nameInAlerts: false,
    });

    // The daily scan writes the reminder and queues its push and its email by id.
    expect((await runJob(notifyDeadlines, {}, { clock })).outcome).toBe('completed');
    const [row] = await getTestDb()
      .select({ id: notifications.id })
      .from(notifications)
      .where(eq(notifications.userId, user.id));
    const notificationId = row?.id ?? '';
    const reminderPayload = { template: 'deadline_reminder', notificationId } as const;
    expect((await peekQueue('notify.email')).map((job) => job.data)).toEqual([reminderPayload]);
    expect((await peekQueue('notify.push')).map((job) => job.data)).toEqual([
      { kind: 'notification', notificationId, sessionIds: null },
    ]);
    const mailer = new CaptureMailer();
    const push = new FakePush();
    const reminder = await runJob(notifyEmail, reminderPayload, { clock, mailer });
    expect(reminder.outcome).toBe('completed');
    const reminderPush = await runJob(
      notifyPush,
      { kind: 'notification', notificationId, sessionIds: null },
      { clock, push },
    );
    expect(reminderPush.outcome).toBe('completed');

    // A changed deadline for the same declaration, and its email.
    const changed = await insertNotification(getTestDb(), {
      userId: user.id,
      ...deadlineChangedRow({
        targetType: 'election',
        targetId: world.electionId,
        officeId: world.officeId,
        declarationId: declaration.id,
        bundleId: newId(),
        changes: [{ field: 'closes_on', old: '2027-03-30', new: DEADLINE_CLOSES_ON, formId: null }],
        utcDate: '2027-03-18',
      }),
    });
    const changedEmail = await runJob(
      notifyEmail,
      { template: 'deadline_changed', notificationId: changed.id, fields: ['closes_on'] },
      { clock, mailer },
    );
    expect(changedEmail.outcome).toBe('completed');
    expect(mailer.sent).toHaveLength(2);
    const changedPush = await runJob(
      notifyPush,
      { kind: 'notification', notificationId: changed.id, sessionIds: null },
      { clock, push },
    );
    expect(changedPush.outcome).toBe('completed');
    expect(push.messages).toHaveLength(2);

    // The line and the plan reached the declaration only: no log line, job payload, notification
    // target, push message or email holds the lower-cased marker.
    expect(anyLineHolds(lowered)).toBe(false);
    expect(await allJobData()).not.toContain(lowered);
    expect(await notificationTargets()).not.toContain(lowered);
    for (const email of mailer.sent) {
      expect(JSON.stringify({ ...email, to: [] })).not.toContain(lowered);
    }
    for (const message of push.messages) {
      expect(JSON.stringify({ ...message, to: '' })).not.toContain(lowered);
    }
  });
});
