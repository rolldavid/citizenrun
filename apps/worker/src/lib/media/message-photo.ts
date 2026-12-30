import {
  conversations,
  emitEvent,
  isExactBlocked,
  isNearBlocked,
  markMessageBlocked,
  markMessageDelivered,
  users,
  visibleConversation,
} from '@citizenrun/db';
import type { Tx } from '@citizenrun/db';
import { newId } from '@citizenrun/shared';
import type { MessageMediaJson } from '@citizenrun/shared';
import { messageMediaKeys } from '@citizenrun/shared/storage';
import { sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { JobContext } from '../../context.ts';
import { RetryableJobError } from '../../jobs/types.ts';
import { listKeys, putObject } from '../bucket-ops.ts';
import { deleteMediaObjects } from '../media-delete.ts';
import { imageBand } from './classifier-bands.ts';
import { ClassifierError } from './classifier.ts';
import { noteOutsideMedia } from './outside-media.ts';
import { PhotoRejected, processPhoto, sha256Of } from './photo.ts';
import type { PhotoOutput, ProcessedPhoto } from './photo.ts';
import { familyOfContentType, sniffImage } from './sniff.ts';
import { readChatOriginal } from './chat-original.ts';
import type { ChatOriginal } from './chat-original.ts';

// L-message-photo: J-media.process for a message photo (CTL-06, CTL-63, CTL-69, INV-41, D-488).
// A photo ends `sent` with both derivatives or `blocked` with none; nothing about it ever reaches
// the admin queue or the AI. No log line carries a key, a hash, a score, a reason or bytes.

// D-249: derivatives never change under their key.
const DERIVATIVE_CACHE_CONTROL = 'public, max-age=31536000, immutable';
const DERIVATIVE_CONTENT_TYPE = 'image/jpeg';
// D-248: the photo types an upload may declare.
const PHOTO_CONTENT_TYPES: ReadonlySet<string> = new Set(['image/jpeg', 'image/png', 'image/webp']);
// The magic numbers of CTL-06 lie in the first 12 bytes.
const SNIFF_BYTES = 12;

type Outcome = 'sent' | 'blocked' | 'discarded' | 'held';

type LoadedMessage = {
  id: string;
  conversation_id: string;
  sender_id: string;
  upload_id: string | null;
  status: string;
  deleted: boolean;
  created_ms: number;
  upload_key: string | null;
  max_bytes: number | null;
  content_type: string | null;
};

const c = alias(conversations, 'c');
const s = alias(users, 's');

// Step 1: the message and its upload, with no text column.
async function loadMessage(ctx: JobContext, messageId: string): Promise<LoadedMessage | null> {
  // index: messages_pkey
  const [row] = await ctx.db.execute<LoadedMessage>(
    sql`select m.id, m.conversation_id, m.sender_id, m.upload_id, m.status,
               m.deleted_at is not null as deleted,
               (extract(epoch from m.created_at) * 1000)::float8 as created_ms,
               up.key as upload_key, up.max_bytes, up.content_type
        from messages m
        left join uploads up on up.id = m.upload_id
        where m.id = ${messageId}::uuid`,
    'objects',
  );
  return row ?? null;
}

async function markOriginalDeleted(
  ctx: JobContext,
  db: Tx | JobContext['db'],
  uploadId: string,
): Promise<void> {
  await db.execute(
    sql`update uploads set object_deleted_at = ${ctx.now().toISOString()}::timestamptz
        where id = ${uploadId}::uuid and object_deleted_at is null`,
  );
}

function messageEvent(userId: string, conversationId: string, messageId: string) {
  return { u: userId, t: 'message', c: conversationId, m: messageId } as const;
}

// Step 12: the row leaves `processing` as `blocked`, and only the sender hears of it (E-05). No
// derivative exists; the original stays for rule H8.
async function blockMessage(ctx: JobContext, message: LoadedMessage): Promise<'blocked'> {
  await ctx.db.transaction(async (tx) => {
    const { changed } = await markMessageBlocked(tx, message.id);
    if (changed) {
      await emitEvent(tx, messageEvent(message.sender_id, message.conversation_id, message.id));
    }
  });
  return 'blocked';
}

// A photo its sender removed while it was processing: the original and every derivative already
// written under the message's prefix go through the media trash (OPS-media-trash).
async function deleteRemovedObjects(
  ctx: JobContext,
  input: { conversationId: string; messageId: string; uploadKey: string | null },
): Promise<void> {
  const objects = input.uploadKey === null ? [] : [input.uploadKey];
  const { prefix } = messageMediaKeys(input.conversationId, input.messageId);
  for await (const item of listKeys(ctx.storage.media, prefix, ctx.signal)) {
    objects.push(item.key);
  }
  await deleteMediaObjects(ctx.storage.media, objects, 'cleanup', {
    now: ctx.now(),
    log: ctx.log,
    signal: ctx.signal,
  });
}

// Step 2: removed by its sender while processing. Every object goes, the row leaves `processing`,
// and nobody is told.
async function discardRemoved(ctx: JobContext, message: LoadedMessage): Promise<void> {
  await deleteRemovedObjects(ctx, {
    conversationId: message.conversation_id,
    messageId: message.id,
    uploadKey: message.upload_key,
  });
  await ctx.db.transaction(async (tx) => {
    if (message.upload_id !== null) {
      await markOriginalDeleted(ctx, tx, message.upload_id);
    }
    await markMessageBlocked(tx, message.id);
  });
}

// Step 7, a known-material match (D-280, D-281): blocked, the sender's frame, and one legal hold
// per message; the original is kept for J-legal.hold and nothing else runs.
async function holdKnownMaterial(ctx: JobContext, message: LoadedMessage): Promise<'held'> {
  await ctx.db.transaction(async (tx) => {
    const { changed } = await markMessageBlocked(tx, message.id);
    if (changed) {
      await emitEvent(tx, messageEvent(message.sender_id, message.conversation_id, message.id));
    }
    // A null answer means this message's hold is already queued (one hold per key).
    await ctx.enqueue(
      'legal.hold',
      {
        holdId: newId(),
        reason: 'ncmec_report',
        targetType: 'message',
        targetId: message.id,
        adminId: null,
      },
      { tx, singletonKey: 'known-material:message:' + message.id },
    );
  });
  return 'held';
}

function outputNamed(photo: ProcessedPhoto, name: PhotoOutput['name']): PhotoOutput | null {
  return photo.outputs.find((output) => output.name === name) ?? null;
}

// Steps 4 and 5 (CTL-06, D-248): the bytes, of an allowed declared type that their magic number bears
// out, before any decode.
export function readPhotoOriginal(
  ctx: JobContext,
  original: ChatOriginal,
): Promise<Uint8Array | null> {
  return readChatOriginal(ctx, original, (bytes) => {
    const declared = familyOfContentType(original.contentType);
    return (
      PHOTO_CONTENT_TYPES.has(original.contentType) &&
      declared !== null &&
      sniffImage(bytes.subarray(0, SNIFF_BYTES)) === declared
    );
  });
}

// Step 10 (D-279, D-415 row 16): only the pass band continues. A classifier failure is retryable.
async function classifierPasses(ctx: JobContext, large: PhotoOutput): Promise<boolean> {
  try {
    const [scores] = await ctx.classifier.score([large.bytes], ctx.signal);
    if (scores === undefined) {
      throw new ClassifierError('no score');
    }
    return imageBand(scores) === 'pass';
  } catch (error) {
    if (error instanceof ClassifierError && !ctx.signal.aborted) {
      throw new RetryableJobError('classifier');
    }
    throw error;
  }
}

/** A photo that may be shown, with both of its derivatives. */
export type ScreenedPhoto = { photo: ProcessedPhoto; large: PhotoOutput; small: PhotoOutput };

/**
 * Steps 6 to 10, the same for a photo in a direct message and in a room: `blocked` is shown to nobody,
 * `known` is kept for a legal hold.
 */
export async function screenChatPhoto(
  ctx: JobContext,
  bytes: Uint8Array,
): Promise<ScreenedPhoto | 'blocked' | 'known'> {
  // Step 6 (D-353, PC-54): a message photo never waits in the admin queue.
  if (await isExactBlocked(ctx.db, sha256Of(bytes))) {
    return 'blocked';
  }
  // Step 7, through the context so a test's matcher reaches it.
  if ((await ctx.knownMaterial(bytes)) === 'match') {
    return 'known';
  }
  // Step 8 (D-250): the variant posts and messages share, in memory.
  let photo: ProcessedPhoto;
  try {
    photo = await processPhoto(bytes, 'post');
  } catch (error) {
    if (error instanceof PhotoRejected) {
      return 'blocked';
    }
    throw error;
  }
  const large = outputNamed(photo, '1080.jpg');
  const small = outputNamed(photo, '320.jpg');
  if (large === null || small === null) {
    return 'blocked';
  }
  // Step 9 (D-353, CTL-69).
  if (await isNearBlocked(ctx.db, photo.dhash)) {
    return 'blocked';
  }
  return (await classifierPasses(ctx, large)) ? { photo, large, small } : 'blocked';
}

// Steps 4 to 11. Nothing reaches the bucket before every check has passed.
async function screenAndDeliver(
  ctx: JobContext,
  message: LoadedMessage,
): Promise<Outcome | 'unchanged'> {
  const {
    upload_id: id,
    upload_key: key,
    max_bytes: maxBytes,
    content_type: contentType,
  } = message;
  if (id === null || key === null || maxBytes === null || contentType === null) {
    return blockMessage(ctx, message);
  }
  const bytes = await readPhotoOriginal(ctx, { uploadId: id, key, maxBytes, contentType });
  const screened = bytes === null ? 'blocked' : await screenChatPhoto(ctx, bytes);
  if (screened === 'blocked') {
    return blockMessage(ctx, message);
  }
  if (screened === 'known') {
    return holdKnownMaterial(ctx, message);
  }
  return deliverMessagePhoto(ctx, {
    messageId: message.id,
    conversationId: message.conversation_id,
    senderId: message.sender_id,
    uploadId: id,
    uploadKey: key,
    outputs: screened.photo,
  });
}

/**
 * Shows a waiting direct message whose photo, video or file may be seen, and tells both people. The
 * caller holds the message's row. False when it was not waiting.
 */
export async function showDirectMessage(
  ctx: JobContext,
  tx: Tx,
  input: {
    messageId: string;
    conversationId: string;
    senderId: string;
    otherId: string;
    media: MessageMediaJson | null;
  },
): Promise<boolean> {
  const { messageId, conversationId, senderId, otherId } = input;
  const { delivered } = await markMessageDelivered(tx, messageId, input.media);
  if (!delivered) {
    return false;
  }
  // Row E-04: the other member hears of it only while the conversation is still visible to
  // them (INV-31).
  // index: conversations_pkey, messages_thread
  const [state] = await tx.execute<{ status: string; visible: boolean; first: boolean }>(
    sql`select ${c.status} as status, ${visibleConversation(otherId, c, s)} as visible,
             not exists (select 1 from messages e
                         where e.conversation_id = ${c.id} and e.sender_id = ${s.id}
                           and e.id < ${messageId}::uuid and e.status in ('sent', 'hidden')
                           and e.deleted_at is null) as first
      from ${conversations} ${c}
      join ${users} ${s} on ${s.id} = ${senderId}::uuid
      where ${c.id} = ${conversationId}::uuid`,
    'objects',
  );
  await emitEvent(tx, messageEvent(senderId, conversationId, messageId));
  if (state?.visible === true) {
    await emitEvent(tx, messageEvent(otherId, conversationId, messageId));
    await emitEvent(tx, { u: otherId, t: 'unread' });
  }
  // P-03 is applied when the push job runs; a request never pushes.
  if (state?.status === 'active') {
    await ctx.enqueue(
      'notify.push',
      { kind: 'message', messageId, recipientId: otherId, sessionIds: null },
      { tx },
    );
    if (state.first) {
      // Nothing was told while there was nothing to see.
      await ctx.enqueue(
        'notify.event',
        { event: 'chat_started', conversationId, userId: otherId },
        { tx },
      );
    }
  }
  return true;
}

/** Step 11: writes the derivatives, then delivers under the row lock, or discards when the photo was removed meanwhile. */
export async function deliverMessagePhoto(
  ctx: JobContext,
  input: {
    messageId: string;
    conversationId: string;
    senderId: string;
    uploadId: string;
    uploadKey: string;
    outputs: ProcessedPhoto;
  },
): Promise<'sent' | 'discarded' | 'unchanged'> {
  const { messageId, conversationId, senderId, uploadId, outputs } = input;
  const keys = messageMediaKeys(conversationId, messageId);
  const large = outputNamed(outputs, '1080.jpg');
  const small = outputNamed(outputs, '320.jpg');
  if (large === null || small === null) {
    throw new Error('The photo function returned no derivative.');
  }
  for (const [key, output] of [
    [keys.full, large],
    [keys.thumb, small],
  ] as const) {
    await putObject(
      ctx.storage.media,
      key,
      output.bytes,
      { contentType: DERIVATIVE_CONTENT_TYPE, cacheControl: DERIVATIVE_CACHE_CONTROL },
      ctx.signal,
    );
  }
  const media: MessageMediaJson = {
    thumb_key: keys.thumb,
    width: large.width,
    height: large.height,
    blurhash: outputs.blurhash,
    original_sha256: outputs.originalSha256,
    sha256: large.sha256,
    // PCM-42: the signed 64-bit value as decimal text.
    dhash: outputs.dhash.toString(),
  };

  const result = await ctx.db.transaction(
    async (tx): Promise<'sent' | 'discarded' | 'unchanged'> => {
      // index: messages_pkey
      const [locked] = await tx.execute<{ status: string; deleted: boolean; other: string }>(
        sql`select m.status, m.deleted_at is not null as deleted,
                 case when cv.user_a = m.sender_id then cv.user_b else cv.user_a end as other
          from messages m
          join conversations cv on cv.id = m.conversation_id
          where m.id = ${messageId}::uuid
          for update of m`,
        'objects',
      );
      if (locked === undefined) {
        return 'unchanged';
      }
      if (locked.deleted) {
        await markMessageBlocked(tx, messageId);
        await markOriginalDeleted(ctx, tx, uploadId);
        return 'discarded';
      }
      if (locked.status !== 'processing') {
        return 'unchanged';
      }
      const shown = await showDirectMessage(ctx, tx, {
        messageId,
        conversationId,
        senderId,
        otherId: locked.other,
        media,
      });
      return shown ? 'sent' : 'unchanged';
    },
  );

  // After the commit: never a bucket call inside a transaction.
  if (result === 'discarded') {
    await deleteRemovedObjects(ctx, { conversationId, messageId, uploadKey: input.uploadKey });
  } else if (result === 'sent') {
    // A delivered photo's original goes, through the media trash (OPS-media-trash).
    await deleteMediaObjects(ctx.storage.media, [input.uploadKey], 'cleanup', {
      now: ctx.now(),
      log: ctx.log,
      signal: ctx.signal,
    });
    await markOriginalDeleted(ctx, ctx.db, uploadId);
  }
  return result;
}

function logDone(ctx: JobContext, message: LoadedMessage, outcome: Outcome): void {
  ctx.log.info('media.done', {
    messageId: message.id,
    outcome,
    latencyMs: Math.max(0, Math.round(ctx.now().getTime() - message.created_ms)),
  });
}

/** J-media.process for a message photo: processing becomes sent or blocked (or a removed photo is discarded), and nothing else. */
export async function processMessagePhoto(
  payload: { messageId: string },
  ctx: JobContext,
): Promise<void> {
  const message = await loadMessage(ctx, payload.messageId);
  // The state check first: a rerun after any outcome changes nothing.
  if (message?.status !== 'processing') {
    return;
  }
  if (message.deleted) {
    await discardRemoved(ctx, message);
    logDone(ctx, message, 'discarded');
    return;
  }
  // D-556: before any refusal, so a photo that is then blocked still counts. The email is read
  // only for this call.
  const [sender] = await ctx.db.execute<{ role: string; email: string | null }>(
    sql`select role, email from users where id = ${message.sender_id}::uuid`,
    'objects',
  );
  if (sender !== undefined) {
    await noteOutsideMedia(ctx.db, sender, ctx.flags);
  }

  let outcome: Outcome | 'unchanged';
  try {
    outcome = await screenAndDeliver(ctx, message);
  } catch (error) {
    // Step 13: the last attempt never leaves the row processing; the job still reaches ops.dead.
    if (ctx.job.isFinalAttempt) {
      await blockMessage(ctx, message);
      logDone(ctx, message, 'blocked');
    }
    if (ctx.signal.aborted) {
      throw new RetryableJobError('shutdown');
    }
    throw error;
  }
  // Another run settled the row meanwhile: it logged its own outcome.
  if (outcome !== 'unchanged') {
    logDone(ctx, message, outcome);
  }
}
