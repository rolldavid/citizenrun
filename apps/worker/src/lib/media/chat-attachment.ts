import {
  areFilesStopped,
  blockRoomMessage,
  countSlowFile,
  emitEvent,
  emitRoomChange,
  flagRoomMessage,
  isExactBlocked,
  lockRoom,
  markAttachmentBlocked,
  markAttachmentReady,
  markMessageBlocked,
  mayStillSend,
  placeRoomMessage,
  readAttachmentTarget,
  tellMessage,
} from '@citizenrun/db';
import type { AttachmentTarget, ReadyAttachment, Tx } from '@citizenrun/db';
import { FILE_CONTENT_TYPES, newId } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { JobContext } from '../../context.ts';
import { RetryableJobError } from '../../jobs/types.ts';
import { putObject } from '../bucket-ops.ts';
import { deleteMediaObjects } from '../media-delete.ts';
import { ChatFileCheckError, checkChatFile } from './chat-file-check.ts';
import { readChatOriginal } from './chat-original.ts';
import { readPhotoOriginal, screenChatPhoto, showDirectMessage } from './message-photo.ts';
import { noteOutsideMedia } from './outside-media.ts';
import { sha256Of } from './photo.ts';
import { MediaRefused } from './post-steps.ts';
import {
  openPostVideo,
  readVideoFrames,
  screenVideoFrames,
  videoDigest,
  withPostVideo,
  writePostVideo,
} from './post-video-steps.ts';
import type { OpenedVideo, VideoJobOptions } from './post-video-steps.ts';

// J-media.process for the photo, video or file of a chat message, in a room or between two people. The
// message is shown once its attachment may be, or it is refused; nobody but its author hears of a
// refusal. No log line carries a key, a name, a hash, a score or a reason.

/** Nothing on the way keeps what was sent in a chat; a link says how long the reader's own device may. */
const PRIVATE = 'private, no-store';
/** What was sent in a chat leaves no copy behind when it is deleted. */
const NO_COPY = 'restricted';
const JPEG = 'image/jpeg';

type Upload = NonNullable<AttachmentTarget['upload']>;
/** The word list the words or the name of the file are on. */
type HeldBy = 'slurs' | 'threats' | null;
type Outcome =
  | 'sent'
  | 'held'
  | 'blocked'
  | 'discarded'
  | 'kept'
  /** Refused by something else, or gone with its message, while it was looked at. */
  | 'gone'
  | 'unchanged';

/** What a screen found: it may be shown, with what is stored about it once its objects are written. */
type Screened = 'blocked' | 'known' | ReadyAttachment;

/** The message as it stands under the locks a send, a removal and a sanction take. */
export async function lockAttachment(tx: Tx, id: string): Promise<AttachmentTarget | null> {
  const found = await readAttachmentTarget(tx, id);
  if (found === null) {
    return null;
  }
  const { message } = found;
  if ('roomId' in message) {
    await lockRoom(tx, message.roomId);
  } else {
    // index: messages_pkey
    await tx.execute<never>(sql`select 1 from messages where id = ${message.id}::uuid for update`);
  }
  // Read again: only what is read under the lock stays true.
  return readAttachmentTarget(tx, id);
}

/** Refuses the message and tells its author's open apps. The original waits for the clean-up. */
export async function refuseAttachment(
  tx: Tx,
  target: Pick<AttachmentTarget, 'id' | 'message' | 'senderId'>,
  now: Date,
): Promise<boolean> {
  const { message, senderId } = target;
  await markAttachmentBlocked(tx, target.id);
  if ('roomId' in message) {
    const changed = await blockRoomMessage(tx, { id: message.id, roomId: message.roomId, now });
    if (changed) {
      await emitRoomChange(tx, message.roomId);
    }
    return changed;
  }
  const { changed } = await markMessageBlocked(tx, message.id);
  if (changed && senderId !== null) {
    await emitEvent(tx, {
      u: senderId,
      t: 'message',
      c: message.conversationId,
      m: message.id,
    });
  }
  return changed;
}

async function refuse(ctx: JobContext, target: AttachmentTarget): Promise<'blocked'> {
  await ctx.db.transaction(async (tx) => {
    const now = await lockAttachment(tx, target.id);
    if (now !== null) {
      await refuseAttachment(tx, now, ctx.now());
    }
  });
  return 'blocked';
}

/** Known material (D-280, D-281): refused, and its original is kept for one legal hold. */
async function keepForHold(ctx: JobContext, target: AttachmentTarget): Promise<'kept'> {
  const targetType = 'roomId' in target.message ? 'room_message' : 'message';
  await ctx.db.transaction(async (tx) => {
    const now = await lockAttachment(tx, target.id);
    if (now === null) {
      return;
    }
    await refuseAttachment(tx, now, ctx.now());
    await ctx.enqueue(
      'legal.hold',
      {
        holdId: newId(),
        reason: 'ncmec_report',
        targetType,
        targetId: target.message.id,
        adminId: null,
      },
      { tx, singletonKey: `known-material:${targetType}:${target.message.id}` },
    );
  });
  return 'kept';
}

async function markOriginalDeleted(ctx: JobContext, uploadId: string): Promise<void> {
  await ctx.db.execute(
    sql`update uploads set object_deleted_at = ${ctx.now().toISOString()}::timestamptz
        where id = ${uploadId}::uuid and object_deleted_at is null`,
  );
}

async function deleteOriginal(ctx: JobContext, upload: Upload): Promise<void> {
  if (upload.objectDeletedAt !== null) {
    return;
  }
  await deleteMediaObjects(ctx.storage.media, [upload.key], NO_COPY, {
    now: ctx.now(),
    log: ctx.log,
    signal: ctx.signal,
  });
  await markOriginalDeleted(ctx, upload.id);
}

/** Deletes what this run has written, where nobody is shown it. */
async function deleteWritten(ctx: JobContext, target: AttachmentTarget): Promise<void> {
  const { object, thumb, poster } = target.keys;
  const keys = [object, thumb, poster].filter((key): key is string => key !== null);
  await deleteMediaObjects(ctx.storage.media, keys, NO_COPY, {
    now: ctx.now(),
    log: ctx.log,
    signal: ctx.signal,
  });
}

/** Its author took it away while it was looked at: everything goes, and nobody is told. */
async function discard(ctx: JobContext, target: AttachmentTarget): Promise<'discarded'> {
  await deleteWritten(ctx, target);
  if (target.upload !== null) {
    await deleteOriginal(ctx, target.upload);
  }
  await ctx.db.transaction(async (tx) => {
    const now = await lockAttachment(tx, target.id);
    if (now !== null) {
      await refuseAttachment(tx, now, ctx.now());
    }
  });
  return 'discarded';
}

/** Shows the message, under the locks, if it still waits and its author may still write there. */
async function deliver(
  ctx: JobContext,
  target: AttachmentTarget,
  ready: ReadyAttachment,
  heldBy: HeldBy,
): Promise<Outcome> {
  const now = ctx.now();
  return ctx.db.transaction(async (tx): Promise<Outcome> => {
    const present = await lockAttachment(tx, target.id);
    if (present === null || present.state === 'blocked') {
      return 'gone';
    }
    if (present.state !== 'processing') {
      return 'unchanged';
    }
    if (present.removed) {
      return 'discarded';
    }
    const { message, senderId } = present;
    if (!present.waiting || senderId === null) {
      await refuseAttachment(tx, present, now);
      return 'blocked';
    }
    if ('conversationId' in message) {
      await markAttachmentReady(tx, target.id, ready);
      const { id: messageId, conversationId } = message;
      // index: conversations_pkey
      const [other] = await tx.execute<{ id: string }>(
        sql`select case when user_a = ${senderId}::uuid then user_b else user_a end as id
            from conversations where id = ${conversationId}::uuid`,
        'objects',
      );
      if (other === undefined) {
        return 'unchanged';
      }
      await showDirectMessage(ctx, tx, {
        messageId,
        conversationId,
        senderId,
        otherId: other.id,
        media: null,
      });
      return 'sent';
    }
    const { id: messageId, roomId } = message;
    const allowed = await mayStillSend(tx, { messageId, roomId, now });
    if (allowed === null) {
      await refuseAttachment(tx, present, now);
      return 'blocked';
    }
    const status = heldBy === null ? 'sent' : 'held';
    await markAttachmentReady(tx, target.id, ready);
    await placeRoomMessage(tx, { id: messageId, roomId, senderId, status, now });
    await emitRoomChange(tx, roomId);
    if (heldBy !== null) {
      await flagRoomMessage(tx, { messageId, source: 'keyword', label: heldBy, now });
    } else {
      const { kind, isReply } = allowed;
      await tellMessage(ctx.enqueue, tx, { roomId, messageId, kind, isReply });
    }
    return status;
  });
}

async function putPrivate(
  ctx: JobContext,
  key: string,
  bytes: Uint8Array,
  contentType: string,
): Promise<void> {
  await putObject(
    ctx.storage.media,
    key,
    bytes,
    { contentType, cacheControl: PRIVATE },
    ctx.signal,
  );
}

function originalOf(upload: Upload) {
  return {
    uploadId: upload.id,
    key: upload.key,
    maxBytes: upload.maxBytes,
    contentType: upload.contentType,
  };
}

/** The objects of a photo are the ones written here; the original is never shown. */
async function screenPhoto(
  ctx: JobContext,
  target: AttachmentTarget,
  upload: Upload,
): Promise<Screened> {
  const bytes = await readPhotoOriginal(ctx, originalOf(upload));
  const screened = bytes === null ? 'blocked' : await screenChatPhoto(ctx, bytes);
  if (typeof screened === 'string') {
    return screened;
  }
  const { photo, large, small } = screened;
  if (target.keys.thumb === null) {
    throw new Error('A photo has no key for its thumbnail.');
  }
  await putPrivate(ctx, target.keys.object, large.bytes, JPEG);
  await putPrivate(ctx, target.keys.thumb, small.bytes, JPEG);
  return {
    contentType: JPEG,
    sizeBytes: large.bytes.byteLength,
    width: large.width,
    height: large.height,
    durationMs: null,
    blurhash: photo.blurhash,
    sha256: large.sha256,
    dhash: photo.dhash,
  };
}

/** A file is kept as it was sent, once it is what it says and nothing in it runs or loads. */
async function screenFile(
  ctx: JobContext,
  target: AttachmentTarget,
  upload: Upload,
): Promise<Screened> {
  const { contentType } = upload;
  if (!FILE_CONTENT_TYPES.some((type) => type === contentType)) {
    return 'blocked';
  }
  if (await areFilesStopped(ctx.db, upload.userId, ctx.now())) {
    return 'blocked';
  }
  const bytes = await readChatOriginal(ctx, originalOf(upload), async (read) => {
    try {
      const { refusal, slow } = await checkChatFile(read, contentType, ctx.signal);
      if (slow) {
        await countSlowFile(ctx.db, upload.userId, ctx.now());
      }
      return refusal === null;
    } catch (error) {
      // One that ends the check each time costs as much as a slow one.
      if (error instanceof ChatFileCheckError && ctx.job.isFinalAttempt) {
        await countSlowFile(ctx.db, upload.userId, ctx.now());
      }
      throw error;
    }
  });
  if (bytes === null) {
    return 'blocked';
  }
  const sha256 = sha256Of(bytes);
  if (await isExactBlocked(ctx.db, sha256)) {
    return 'blocked';
  }
  await putPrivate(ctx, target.keys.object, bytes, 'application/octet-stream');
  return {
    contentType,
    sizeBytes: bytes.byteLength,
    width: null,
    height: null,
    durationMs: null,
    blurhash: null,
    sha256,
    dhash: null,
  };
}

/** The frames of a video compared with known material, beside its poster. */
const KNOWN_MATERIAL_FRAMES = 10;

/** Whether the poster, or one of some frames spread evenly over a video, is known material (D-280). */
async function isKnownVideo(
  ctx: JobContext,
  opened: OpenedVideo,
  frames: readonly Uint8Array[],
): Promise<boolean> {
  const count = Math.min(frames.length, KNOWN_MATERIAL_FRAMES);
  const some = Array.from(
    { length: count },
    (_, index) => frames[Math.floor((index * frames.length) / count)],
  );
  for (const image of [opened.large.bytes, ...some]) {
    if (image !== undefined && (await ctx.knownMaterial(image)) === 'match') {
      return true;
    }
  }
  return false;
}

async function screenVideo(
  ctx: JobContext,
  target: AttachmentTarget,
  upload: Upload,
  options: VideoJobOptions,
): Promise<Screened> {
  const { object, thumb, poster } = target.keys;
  if (thumb === null || poster === null) {
    throw new Error('A video has no key for its pictures.');
  }
  const source = { upload: { ...upload, kind: 'video' as const }, ownerId: upload.userId };
  try {
    return await withPostVideo(ctx, { ...source, purpose: 'chat' }, async (checked, dir) => {
      const opened = await openPostVideo(ctx, checked, dir, options, () => ctx.touch());
      if (opened === 'blocked') {
        return 'blocked';
      }
      // Nothing sent in a chat waits for an admin: what does not pass is refused.
      const frames = await readVideoFrames(ctx, opened, options.transcodeTimeoutMs);
      if (await isKnownVideo(ctx, opened, frames)) {
        return 'known';
      }
      const screened = await screenVideoFrames(ctx, opened, frames);
      if (screened.band !== 'pass') {
        return 'blocked';
      }
      const digest = await videoDigest(opened);
      await writePostVideo(ctx, { object, thumb, poster }, opened, digest.bytes, PRIVATE);
      return {
        contentType: 'video/mp4',
        sizeBytes: digest.bytes,
        width: opened.output.width,
        height: opened.output.height,
        durationMs: opened.output.durationMs,
        blurhash: opened.poster.blurhash,
        sha256: digest.sha256,
        dhash: opened.poster.dhash,
      };
    });
  } catch (error) {
    if (error instanceof MediaRefused) {
      return 'blocked';
    }
    throw error;
  }
}

async function settle(
  ctx: JobContext,
  target: AttachmentTarget,
  heldBy: HeldBy,
  video: VideoJobOptions | null,
): Promise<Outcome> {
  const { upload, kind } = target;
  if (
    upload?.purpose !== 'chat' ||
    upload.userId !== target.senderId ||
    upload.kind !== kind ||
    upload.objectDeletedAt !== null
  ) {
    return refuse(ctx, target);
  }
  const screened =
    kind === 'photo'
      ? await screenPhoto(ctx, target, upload)
      : kind === 'file'
        ? await screenFile(ctx, target, upload)
        : await screenVideo(ctx, target, upload, video ?? wrongQueue());
  if (screened === 'blocked') {
    return refuse(ctx, target);
  }
  if (screened === 'known') {
    return keepForHold(ctx, target);
  }
  const outcome = await deliver(ctx, target, screened, heldBy);
  // After the commit: never a bucket call inside a transaction.
  if (outcome === 'sent' || outcome === 'held') {
    await deleteOriginal(ctx, upload);
  } else if (outcome === 'discarded') {
    await discard(ctx, target);
  } else if (outcome !== 'unchanged') {
    await deleteWritten(ctx, target);
  }
  return outcome;
}

function wrongQueue(): never {
  throw new Error('A video came to a queue without its bounds.');
}

/** J-media.process for a chat: `video` holds the bounds of the video queue, and is null on the others. */
export async function processChatAttachment(
  payload: { attachmentId: string; heldBy: HeldBy },
  ctx: JobContext,
  video: VideoJobOptions | null,
): Promise<void> {
  const target = await readAttachmentTarget(ctx.db, payload.attachmentId);
  if (target === null) {
    ctx.log.info('media.skipped', { target: 'chat', reason: 'not_found' });
    return;
  }
  if (target.state !== 'processing') {
    // A run that was cut off after its commit left the original of what is shown now.
    if (target.state === 'ready' && target.upload !== null) {
      await deleteOriginal(ctx, target.upload);
    }
    return;
  }
  const started = target.createdAt.getTime();
  const done = (outcome: Outcome): void => {
    ctx.log.info('media.done', {
      attachmentId: target.id,
      outcome,
      latencyMs: Math.max(0, Math.round(ctx.now().getTime() - started)),
    });
  };
  if (target.removed) {
    done(await discard(ctx, target));
    return;
  }
  // D-556: before any refusal, so what is then refused still counts.
  const [sender] = await ctx.db.execute<{ role: string; email: string | null }>(
    sql`select role, email from users where id = ${target.senderId}::uuid`,
    'objects',
  );
  if (sender !== undefined) {
    await noteOutsideMedia(ctx.db, sender, ctx.flags);
  }
  let outcome: Outcome;
  try {
    outcome = await settle(ctx, target, payload.heldBy, video);
  } catch (error) {
    // The last attempt never leaves a message waiting; the job still reaches ops.dead.
    if (ctx.job.isFinalAttempt) {
      done(await refuse(ctx, target));
    }
    if (ctx.signal.aborted && !(error instanceof RetryableJobError)) {
      throw new RetryableJobError('shutdown');
    }
    throw error;
  }
  if (outcome !== 'unchanged') {
    done(outcome);
  }
}
