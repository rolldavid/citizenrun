import { moderationFlags, people, uploads, users } from '@citizenrun/db';
import { newId } from '@citizenrun/shared';
import { and, eq, isNull, sql } from 'drizzle-orm';
import type { JobContext } from '../../context.ts';
import {
  ObjectTooLargeError,
  getObjectBytes,
  headObject,
  putObject,
} from '../../lib/bucket-ops.ts';
import { deleteMediaObjects } from '../../lib/media-delete.ts';
import type { MediaDeleteReason } from '../../lib/media-delete.ts';
import { isExactBlocked, isNearBlocked } from '../../lib/media/blocklist.ts';
import { holdLabel, imageBand } from '../../lib/media/classifier-bands.ts';
import { ClassifierError } from '../../lib/media/classifier.ts';
import { noteOutsideMedia } from '../../lib/media/outside-media.ts';
import {
  finishPersonPhotoPass,
  lockPendingPersonPhoto,
  personPhotoKey,
  personPhotoUploaderRole,
  promotePersonPhoto,
} from '../../lib/media/person-photo.ts';
import type { PersonPhotoUploaderRole } from '../../lib/media/person-photo.ts';
import { PhotoRejected, processPhoto, sha256Of } from '../../lib/media/photo.ts';
import type { PhotoOutput, ProcessedPhoto } from '../../lib/media/photo.ts';
import { familyOfContentType, sniffImage } from '../../lib/media/sniff.ts';
import { RetryableJobError } from '../types.ts';

// J-media.process for a person photo (CTL-60, CTL-63): re-encode the owner's or an admin's
// upload into one 320-wide output, screen it, and make it the person's photo, or keep it pending
// for the admin while others see the current photo. No log line, error or payload carries a key, a
// URL, a hash, a score, a name or an email.

export type PersonPhotoTarget = { target: 'person_photo'; personId: string; uploadId: string };

/** Why a person photo upload was refused for good, or why its last attempt gave up. */
type PersonPhotoFailReason =
  | 'missing'
  | 'too_large'
  | 'bad_type'
  | 'unsupported_format'
  | 'undecodable'
  | 'too_many_pixels'
  | 'retries_exhausted';

/** A held photo's flag: its source, label and whether the admin queue shows it blurred. */
type PersonPhotoHold =
  | { source: 'image'; label: 'nsfw' | 'nsfl'; blurred: boolean }
  | { source: 'image'; label: 'classifier_error'; blurred: true }
  | { source: 'hash'; label: 'blocklist_near'; blurred: true };

// D-249: derivatives never change under their key.
const DERIVATIVE_CACHE_CONTROL = 'public, max-age=31536000, immutable';
const DERIVATIVE_CONTENT_TYPE = 'image/jpeg';
// D-248: the photo types an upload may declare.
const PHOTO_CONTENT_TYPES: ReadonlySet<string> = new Set(['image/jpeg', 'image/png', 'image/webp']);
// The magic numbers of CTL-06 lie in the first 12 bytes.
const SNIFF_BYTES = 12;

type Upload = {
  id: string;
  userId: string;
  key: string;
  contentType: string;
  maxBytes: number;
  consumedAt: Date | null;
  objectDeletedAt: Date | null;
};

type PersonPhoto = {
  personId: string;
  upload: Upload;
  /** The 320-wide output's key, which `photo_pending_key` names while this upload waits. */
  key: string;
  role: PersonPhotoUploaderRole;
};

/** How far one attempt got: the output written, then made the photo, or held for review. */
type Progress = { written: boolean; promoted: boolean; held: boolean };

/** A failure no retry can fix; the job records it and returns. */
class PersonPhotoRefused extends Error {
  override readonly name = 'PersonPhotoRefused';
  readonly reason: PersonPhotoFailReason;

  constructor(reason: PersonPhotoFailReason) {
    super(reason);
    this.reason = reason;
  }
}

async function markOriginalDeleted(ctx: JobContext, uploadId: string): Promise<void> {
  await ctx.db
    .update(uploads)
    .set({ objectDeletedAt: ctx.now() })
    .where(and(eq(uploads.id, uploadId), isNull(uploads.objectDeletedAt)));
}

// CTL-63 "Upload original". A block-list refusal deletes it at once with no trash copy (D-491,
// D-757); a passed original goes through the media trash (OPS-media-trash).
async function deleteOriginal(
  ctx: JobContext,
  upload: Upload,
  reason: Extract<MediaDeleteReason, 'cleanup' | 'restricted'>,
): Promise<void> {
  await deleteMediaObjects(ctx.storage.media, [upload.key], reason, {
    now: ctx.now(),
    log: ctx.log,
    signal: ctx.signal,
  });
  await markOriginalDeleted(ctx, upload.id);
}

// The upload leaves the person: the pending key is cleared where it still names this upload, and
// the cleanup job deletes its objects and its original.
async function discard(ctx: JobContext, personId: string, uploadId: string): Promise<void> {
  await ctx.db.transaction(async (tx) => {
    await tx
      .update(people)
      .set({ photoPendingKey: null })
      .where(
        and(
          eq(people.id, personId),
          eq(people.photoPendingKey, personPhotoKey(personId, uploadId)),
        ),
      );
    await ctx.enqueue('uploads.cleanup', { scope: 'person_photo', personId, uploadId }, { tx });
  });
}

// An open hold on the person's photo: the pending upload already waits for the admin or the second
// look.
async function photoHeld(ctx: JobContext, personId: string): Promise<boolean> {
  // index: moderation_flags_target
  const [row] = await ctx.db.execute<{ found: boolean }>(
    sql`select exists (
          select 1 from moderation_flags
          where target_type = 'person' and target_id = ${personId}::uuid and field = 'photo'
            and verdict = 'hold' and resolved_at is null
        ) as found`,
    'objects',
  );
  return row?.found === true;
}

// Step 1 and 2: the person, the upload and the uploader's role, or null when the job has nothing
// to do. A superseded or cleared upload goes to the cleanup job, as a superseded avatar does.
async function load(ctx: JobContext, payload: PersonPhotoTarget): Promise<PersonPhoto | null> {
  const { personId, uploadId } = payload;
  const key = personPhotoKey(personId, uploadId);
  const [person] = await ctx.db
    .select({ photoKey: people.photoKey, photoPendingKey: people.photoPendingKey })
    .from(people)
    .where(eq(people.id, personId));
  const [upload] = await ctx.db
    .select({
      id: uploads.id,
      userId: uploads.userId,
      key: uploads.key,
      purpose: uploads.purpose,
      contentType: uploads.contentType,
      maxBytes: uploads.maxBytes,
      consumedAt: uploads.consumedAt,
      objectDeletedAt: uploads.objectDeletedAt,
    })
    .from(uploads)
    .where(eq(uploads.id, uploadId));
  if (person === undefined || upload?.purpose !== 'person_photo') {
    ctx.log.info('media.skipped', { target: 'person_photo', reason: 'not_found' });
    return null;
  }
  if (person.photoPendingKey !== key) {
    // Already the photo: only the original's deletion may be left. Otherwise superseded or
    // cleared: the cleanup job keeps the objects of the current photo and deletes the rest.
    if (person.photoKey === key) {
      if (upload.objectDeletedAt === null) {
        await deleteOriginal(ctx, upload, 'cleanup');
      }
      return null;
    }
    await ctx.enqueue('uploads.cleanup', { scope: 'person_photo', personId, uploadId });
    ctx.log.info('media.superseded', { target: 'person_photo' });
    return null;
  }
  const role = await personPhotoUploaderRole(ctx.db, { personId, uploaderId: upload.userId });
  if (role === null) {
    // Neither the owner nor an admin: the claim was revoked or moved since the upload.
    await discard(ctx, personId, uploadId);
    ctx.log.info('media.skipped', { target: 'person_photo', reason: 'not_owner' });
    return null;
  }
  return { personId, upload, key, role };
}

// The object's size and type, then its bytes and magic number (D-248, CTL-06).
async function readOriginal(ctx: JobContext, upload: Upload): Promise<Uint8Array> {
  const head = await headObject(ctx.storage.media, upload.key, ctx.signal);
  if (head === null) {
    throw new PersonPhotoRefused('missing');
  }
  if (head.size > upload.maxBytes) {
    throw new PersonPhotoRefused('too_large');
  }
  if (head.contentType !== upload.contentType || !PHOTO_CONTENT_TYPES.has(upload.contentType)) {
    throw new PersonPhotoRefused('bad_type');
  }
  let bytes: Uint8Array;
  try {
    bytes = await getObjectBytes(ctx.storage.media, upload.key, upload.maxBytes, ctx.signal);
  } catch (error) {
    if (error instanceof ObjectTooLargeError) {
      throw new PersonPhotoRefused('too_large');
    }
    throw error;
  }
  const declared = familyOfContentType(upload.contentType);
  if (declared === null || sniffImage(bytes.subarray(0, SNIFF_BYTES)) !== declared) {
    throw new PersonPhotoRefused('bad_type');
  }
  return bytes;
}

// An exact block-list match (D-353): the pending key is cleared and a resolved flag recorded in
// one transaction; the original goes after the commit, or with the cleanup job when the store
// refuses.
async function refuseBlocked(ctx: JobContext, photo: PersonPhoto): Promise<void> {
  const { personId, upload, key } = photo;
  await ctx.db.transaction(async (tx) => {
    await tx
      .update(people)
      .set({ photoPendingKey: null })
      .where(and(eq(people.id, personId), eq(people.photoPendingKey, key)));
    await tx.insert(moderationFlags).values({
      id: newId(),
      targetType: 'person',
      targetId: personId,
      field: 'photo',
      source: 'hash',
      label: 'blocklist_exact',
      verdict: 'hold',
      blurred: false,
      resolvedAt: ctx.now(),
      resolution: 'removed',
    });
  });
  try {
    await deleteOriginal(ctx, upload, 'restricted');
  } catch {
    ctx.log.warn('media.original_delete_failed', { target: 'person_photo' });
    await ctx.enqueue('uploads.cleanup', { scope: 'person_photo', personId, uploadId: upload.id });
  }
  ctx.log.warn('media.failed', { target: 'person_photo', reason: 'blocklist_exact' });
}

type Screened = { hold: PersonPhotoHold | null; secondLook: boolean; classifierError: boolean };

// The near block-list match on the difference hash, else the classifier's band on the output. Only
// the ai_review band gets the AI second look (INV-10, D-074).
async function screen(
  ctx: JobContext,
  processed: ProcessedPhoto,
  output: PhotoOutput,
): Promise<Screened> {
  if (await isNearBlocked(ctx.db, processed.dhash)) {
    return {
      hold: { source: 'hash', label: 'blocklist_near', blurred: true },
      secondLook: false,
      classifierError: false,
    };
  }
  let scores;
  try {
    [scores] = await ctx.classifier.score([output.bytes], ctx.signal);
    if (scores === undefined) {
      throw new ClassifierError('no score');
    }
  } catch (error) {
    if (!(error instanceof ClassifierError) || ctx.signal.aborted) {
      throw error;
    }
    if (!ctx.job.isFinalAttempt) {
      throw new RetryableJobError('classifier');
    }
    // Held for the admin, never made current unscored (CTL-59).
    return {
      hold: { source: 'image', label: 'classifier_error', blurred: true },
      secondLook: false,
      classifierError: true,
    };
  }
  switch (imageBand(scores)) {
    case 'pass':
      return { hold: null, secondLook: false, classifierError: false };
    case 'ai_review':
      return {
        hold: { source: 'image', label: 'nsfl', blurred: false },
        secondLook: true,
        classifierError: false,
      };
    case 'admin_only':
      return {
        hold: { source: 'image', label: holdLabel(scores), blurred: true },
        secondLook: false,
        classifierError: false,
      };
  }
}

// A held photo (CTL-60): it stays pending, others keep seeing the current photo, and the
// original is kept for the decision (D-281). An upload superseded meanwhile goes to the cleanup job.
async function holdPhoto(
  ctx: JobContext,
  photo: PersonPhoto,
  hold: PersonPhotoHold,
  secondLook: boolean,
): Promise<'held' | 'discarded'> {
  const { personId, upload } = photo;
  return ctx.db.transaction(async (tx) => {
    if (!(await lockPendingPersonPhoto(tx, personId, upload.id))) {
      await ctx.enqueue(
        'uploads.cleanup',
        { scope: 'person_photo', personId, uploadId: upload.id },
        { tx },
      );
      return 'discarded';
    }
    await tx.insert(moderationFlags).values({
      id: newId(),
      targetType: 'person',
      targetId: personId,
      field: 'photo',
      source: hold.source,
      label: hold.label,
      verdict: 'hold',
      blurred: hold.blurred,
      resolvedAt: null,
    });
    if (secondLook) {
      await ctx.enqueue(
        'moderate.photo',
        { target: 'person_photo', personId, uploadId: upload.id },
        { tx },
      );
    }
    return 'held';
  });
}

/**
 * The pass in one transaction with the person locked: the photo, its `overrides` entries and the
 * previous uploaded photo's cleanup. False when the upload was superseded meanwhile, whose objects
 * then go to the cleanup job.
 */
async function promote(
  ctx: JobContext,
  photo: PersonPhoto,
  output: { width: number; height: number },
): Promise<boolean> {
  const { personId, upload } = photo;
  return ctx.db.transaction(async (tx) => {
    if (!(await lockPendingPersonPhoto(tx, personId, upload.id))) {
      await ctx.enqueue(
        'uploads.cleanup',
        { scope: 'person_photo', personId, uploadId: upload.id },
        { tx },
      );
      return false;
    }
    const { previousUploadId } = await promotePersonPhoto(tx, {
      personId,
      uploadId: upload.id,
      uploaderRole: photo.role,
      uploaderId: upload.userId,
      width: output.width,
      height: output.height,
      now: ctx.now(),
    });
    if (previousUploadId !== null) {
      await ctx.enqueue(
        'uploads.cleanup',
        { scope: 'person_photo', personId, uploadId: previousUploadId },
        { tx },
      );
    }
    return true;
  });
}

// Step 4 to 6.
async function processLoaded(
  ctx: JobContext,
  photo: PersonPhoto,
  progress: Progress,
): Promise<void> {
  const { upload, key } = photo;
  const bytes = await readOriginal(ctx, upload);
  if (await isExactBlocked(ctx.db, sha256Of(bytes))) {
    await refuseBlocked(ctx, photo);
    return;
  }
  let processed: ProcessedPhoto;
  try {
    processed = await processPhoto(bytes, 'person');
  } catch (error) {
    if (error instanceof PhotoRejected) {
      throw new PersonPhotoRefused(error.reason);
    }
    throw error;
  }
  const output = processed.outputs.find((each) => each.name === '320.jpg');
  if (output === undefined) {
    throw new PersonPhotoRefused('undecodable');
  }
  const screened = await screen(ctx, processed, output);
  // A retry overwrites the same key.
  progress.written = true;
  await putObject(
    ctx.storage.media,
    key,
    output.bytes,
    { contentType: DERIVATIVE_CONTENT_TYPE, cacheControl: DERIVATIVE_CACHE_CONTROL },
    ctx.signal,
  );
  if (screened.hold !== null) {
    const held = await holdPhoto(ctx, photo, screened.hold, screened.secondLook);
    if (held === 'discarded') {
      ctx.log.info('media.superseded', { target: 'person_photo' });
      return;
    }
    progress.held = true;
    if (screened.classifierError) {
      ctx.log.error('media.classifier_error', { target: 'person_photo' });
      throw new RetryableJobError('classifier');
    }
    return;
  }
  if (!(await promote(ctx, photo, output))) {
    ctx.log.info('media.superseded', { target: 'person_photo' });
    return;
  }
  progress.promoted = true;
  await finishPersonPhotoPass(ctx, upload);
}

// A permanent failure: the pending key is cleared and the upload's objects and original go to the
// cleanup job; others keep the current photo.
async function refuse(
  ctx: JobContext,
  photo: PersonPhoto,
  reason: PersonPhotoFailReason,
): Promise<void> {
  await discard(ctx, photo.personId, photo.upload.id);
  ctx.log.warn('media.failed', { target: 'person_photo', reason });
}

// The last attempt gives up. A photo this attempt already made current has passed: only its
// original was left. Otherwise the upload is discarded; each write is tried on its own, so a bucket
// that is down does not stop the database write.
async function giveUp(ctx: JobContext, photo: PersonPhoto, progress: Progress): Promise<void> {
  if (progress.promoted) {
    try {
      await deleteOriginal(ctx, photo.upload, 'cleanup');
    } catch {
      // The job goes to ops.dead, which alerts.
    }
    return;
  }
  try {
    await discard(ctx, photo.personId, photo.upload.id);
  } catch {
    // As above.
  }
  ctx.log.warn('media.failed', { target: 'person_photo', reason: 'retries_exhausted' });
}

/** J-media.process for one person photo upload. */
export async function processPersonPhoto(
  payload: PersonPhotoTarget,
  ctx: JobContext,
): Promise<void> {
  const photo = await load(ctx, payload);
  if (photo === null) {
    return;
  }
  // D-556: before any refusal, so a photo that is then blocked or held still counts.
  const [uploader] = await ctx.db
    .select({ role: users.role, email: users.email })
    .from(users)
    .where(eq(users.id, photo.upload.userId));
  if (uploader !== undefined) {
    await noteOutsideMedia(ctx.db, uploader, ctx.flags);
  }
  // Already held for the admin or the second look: a rerun changes nothing. The output's object
  // tells this upload's hold from one an earlier upload left open.
  if (
    (await photoHeld(ctx, photo.personId)) &&
    (await headObject(ctx.storage.media, photo.key, ctx.signal)) !== null
  ) {
    return;
  }
  const progress: Progress = { written: false, promoted: false, held: false };
  try {
    try {
      await processLoaded(ctx, photo, progress);
    } catch (error) {
      if (error instanceof PersonPhotoRefused) {
        await refuse(ctx, photo, error.reason);
        return;
      }
      throw error;
    }
  } catch (error) {
    // A held photo keeps its pending key and its original for the decision (D-281).
    if (ctx.job.isFinalAttempt && !progress.held) {
      await giveUp(ctx, photo, progress);
    }
    if (ctx.signal.aborted) {
      throw new RetryableJobError('shutdown');
    }
    throw error;
  }
}
