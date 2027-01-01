import { randomUUID } from 'node:crypto';
import { GetObjectCommand, HeadObjectCommand } from '@aws-sdk/client-s3';
import { createPresignedPost } from '@aws-sdk/s3-presigned-post';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { visibleTo } from '@citizenrun/db';
import type { Tx } from '@citizenrun/db';
import {
  ApiError,
  DAILY_SEALED_FILE_QUOTA,
  SEALED_FILE_LINK_SECONDS,
  UPLOAD_POLICY_TTL_S,
  isNewAccount,
} from '@citizenrun/shared';
import type {
  ProtectedFileBody,
  ProtectedFileLinks,
  ProtectedFileLinksBody,
  ProtectedFileTicket,
} from '@citizenrun/shared';
import { sealedFileKey } from '@citizenrun/shared/storage';
import { sql } from 'drizzle-orm';
import type { Deps } from '../../deps.ts';
import { OUTBOUND_TIMEOUT_MS } from '../../lib/outbound-fetch.ts';
import { countWindow, retryAfterSeconds, userKey } from '../../middleware/rate-limit-store.ts';
import type { Viewer } from '../../middleware/session.ts';
import { requireSwitch } from '../moderation/switches.ts';
import { requireDevice } from './devices.ts';
import { protectedOf } from './host.ts';
import { deviceIdOf } from './own-device.ts';
import { refusedInChat, writeProtected } from './refusals.ts';

// The encrypted files of protected chats. The store of objects holds the bytes, and nothing here or
// there says what they are. Once a text has taken a file, nothing says who uploaded it either. Neither a
// link nor a key is ever logged.

const KB = 1024;
const SECOND_MS = 1000;
/** Whatever a file is, this is all that is said about it. */
const SEALED_TYPE = 'application/octet-stream';

/** Files are taken while uploads are open and those of protected chats are. */
async function requireFilesOpen(deps: Deps): Promise<void> {
  await requireSwitch(deps, 'uploads_open', 'uploads_paused');
  await requireSwitch(deps, 'protected_files', 'uploads_paused');
}

type Uploader = Pick<Viewer, 'userId' | 'createdAt'>;

const quotaOf = ({ createdAt }: Uploader, now: Date) =>
  DAILY_SEALED_FILE_QUOTA[isNewAccount(createdAt, now) ? 'newAccount' : 'established'];

const overForToday = (now: Date): ApiError =>
  new ApiError('daily_limit_reached', { retryAfterSeconds: retryAfterSeconds('1d', now) });

/** Counts tries of the day, each in a statement of its own, so that a refused one stays counted. */
async function countTries(deps: Deps, viewer: Uploader, tries: number, now: Date): Promise<void> {
  const key = userKey(viewer.userId, 'sealed_files', '1d');
  if ((await countWindow(deps.db, key, '1d', now, tries)) > quotaOf(viewer, now).files) {
    throw overForToday(now);
  }
}

/**
 * Counts one more file and its bytes, in kilobytes, before a place is held for it. Bytes that are too
 * much for today are not taken off what is left: a smaller file may still go.
 */
async function countSealedFile(
  deps: Deps,
  viewer: Uploader,
  sealedBytes: number,
  now: Date,
): Promise<void> {
  await countTries(deps, viewer, 1, now);
  const key = userKey(viewer.userId, 'sealed_kb', '1d');
  await deps.db.transaction(async (tx) => {
    const written = await countWindow(tx, key, '1d', now, Math.ceil(sealedBytes / KB));
    if (written > quotaOf(viewer, now).bytes / KB) {
      throw overForToday(now);
    }
  });
}

/** Refuses a place for a file that this person could not send into this chat. */
async function requireMaySend(
  tx: Tx,
  deps: Deps,
  of: { queueId: string; accountId: string; now: Date },
): Promise<void> {
  const may = await protectedOf(deps).mayWriteInto(tx, of);
  if (!may.ok) {
    throw refusedInChat(may, of.now);
  }
  await refuseInRequest(tx, of.queueId);
}

/** A place for one encrypted file of exactly this size, and the leave to put it there. */
export async function createSealedUpload(
  deps: Deps,
  viewer: Viewer,
  { chat, sealedBytes }: ProtectedFileBody,
): Promise<ProtectedFileTicket> {
  await requireFilesOpen(deps);
  // A session without a device uses up nothing of what the devices of its account may send.
  await deviceIdOf(deps.db, viewer);
  await countSealedFile(deps, viewer, sealedBytes, deps.clock.now());
  const file = randomUUID();
  // Not the id of the file: whoever sees a link learns nothing that a text names.
  const key = sealedFileKey(randomUUID());
  await writeProtected(deps, async (tx, now) => {
    const { accountId } = await requireDevice(tx, viewer);
    if (chat !== null) {
      await requireMaySend(tx, deps, { queueId: chat, accountId, now });
    }
    await tx.execute<never>(
      sql`insert into chat_sealed_files (id, queue_id, account_id, object_key, sealed_bytes, created_at)
          values (${file}::uuid, ${chat}::uuid, ${accountId}::uuid, ${key}, ${sealedBytes},
                  ${now.toISOString()}::timestamptz)`,
    );
  });
  return { file, upload: await uploadOf(deps, key, sealedBytes) };
}

/** The leave to put exactly so many encrypted bytes under this key, for a few minutes. */
export async function uploadOf(
  deps: Deps,
  key: string,
  bytes: number,
): Promise<ProtectedFileTicket['upload']> {
  const { client, bucket } = deps.storage.media;
  const { url, fields } = await createPresignedPost(client, {
    Bucket: bucket,
    Key: key,
    Conditions: [
      ['eq', '$Content-Type', SEALED_TYPE],
      ['content-length-range', bytes, bytes],
    ],
    Fields: { 'Content-Type': SEALED_TYPE },
    Expires: UPLOAD_POLICY_TTL_S,
  });
  return { url, fields };
}

const idArray = (ids: readonly string[]) =>
  sql`array[${sql.join(
    ids.map((id) => sql`${id}`),
    sql`, `,
  )}]::uuid[]`;

/**
 * Looks which of the own files have arrived, before a text names them. It asks the store of objects, so it
 * comes before the transaction of the text. A file that is not there is refused by the text, and is one
 * more try of the day. A text that comes again has its files already, whatever is open by then.
 */
export async function noteArrived(
  deps: Deps,
  viewer: Viewer,
  files: readonly string[],
): Promise<void> {
  if (files.length === 0) {
    return;
  }
  // index: chat_sealed_files_pkey
  const unused = await deps.db.execute<{ id: string; key: string; bytes: string; state: string }>(
    sql`select id, object_key as key, sealed_bytes::text as bytes, state from chat_sealed_files
        where id = any(${idArray(files)}) and account_id = ${viewer.userId}::uuid
          and state in ('uploading', 'ready')`,
    'objects',
  );
  if (unused.length === 0) {
    return;
  }
  await requireFilesOpen(deps);
  const waiting = unused.filter(({ state }) => state === 'uploading');
  const arrived = await Promise.all(waiting.map((file) => hasArrived(deps, file)));
  const ids = waiting.filter((_, at) => arrived[at] === true).map(({ id }) => id);
  if (ids.length > 0) {
    // index: chat_sealed_files_pkey
    await deps.db.execute<never>(
      sql`update chat_sealed_files set state = 'ready'
          where id = any(${idArray(ids)}) and state = 'uploading'`,
    );
  }
  if (ids.length < waiting.length) {
    await countTries(deps, viewer, waiting.length - ids.length, deps.clock.now());
  }
}

/** Whether the object is there, with the size that was said. */
export async function hasArrived(
  deps: Deps,
  file: { key: string; bytes: string | number },
): Promise<boolean> {
  const { client, bucket } = deps.storage.media;
  try {
    const head = await client.send(new HeadObjectCommand({ Bucket: bucket, Key: file.key }));
    return head.ContentLength === Number(file.bytes);
  } catch (error) {
    if (isMissing(error)) {
      return false;
    }
    throw error;
  }
}

/** The bytes of an object that has arrived; null when it is gone again. */
export async function readObject(deps: Deps, key: string): Promise<Uint8Array | null> {
  const { client, bucket } = deps.storage.media;
  try {
    const object = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }), {
      abortSignal: AbortSignal.timeout(OUTBOUND_TIMEOUT_MS.bucket),
    });
    return (await object.Body?.transformToByteArray()) ?? null;
  } catch (error) {
    if (isMissing(error)) {
      return null;
    }
    throw error;
  }
}

/** The store of objects answers a missing key of HeadObject with 404 and no code, and one of GetObject with 404 too. */
function isMissing(error: unknown): boolean {
  const status = (error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;
  return status === 404;
}

/**
 * A request carries words alone, as every request to somebody new does. It is asked once the text is
 * stored and its chat is held, so that an answer in between counts.
 */
export async function refuseFilesInRequest(
  tx: Tx,
  queueId: string,
  files: readonly string[],
): Promise<void> {
  if (files.length > 0) {
    await refuseInRequest(tx, queueId);
  }
}

async function refuseInRequest(tx: Tx, queueId: string): Promise<void> {
  // index: chat_queues_pkey, conversations_pkey
  const [row] = await tx.execute<{ open: boolean }>(
    sql`select c.status = 'active' as open from chat_queues q
        join conversations c on c.id = q.conversation_id where q.id = ${queueId}::uuid`,
    'objects',
  );
  // A declined one answers like a request, and a chat without a conversation is none.
  if (row?.open === false) {
    throw new ApiError('request_text_only');
  }
}

/** A link for each of these files that a device of a chat may open now. */
export async function linkSealedFiles(
  deps: Deps,
  viewer: Viewer,
  { files }: ProtectedFileLinksBody,
): Promise<ProtectedFileLinks> {
  const now = deps.clock.now();
  const deviceId = await deviceIdOf(deps.db, viewer);
  const a = sql`${viewer.userId}::uuid`;
  // index: chat_sealed_files_pkey, chat_queues_pkey, chat_cursors_pkey, conversations_pkey, room_members_pkey
  const rows = await deps.db.execute<{ id: string; key: string }>(
    sql`select f.id, f.object_key as key
        from chat_sealed_files f
        join chat_queues q on q.id = f.queue_id
        join chat_cursors k on k.queue_id = q.id and k.device_id = ${deviceId}::uuid
                           and k.status = 'active'
        where f.id = any(${idArray(files)}) and f.state = 'used'
          and (q.account_id = ${a}
               or exists (select 1 from conversations c
                          where c.id = q.conversation_id and ${a} in (c.user_a, c.user_b)
                            and ${visibleTo(
                              viewer.userId,
                              sql`case when c.user_a = ${a} then c.user_b else c.user_a end`,
                            )})
               or exists (select 1 from room_members m join rooms r on r.id = m.room_id
                          where m.room_id = q.room_id and m.user_id = ${a} and m.status = 'active'
                            and r.state <> 'hidden'))`,
    'objects',
  );
  const expiresAt = new Date(now.getTime() + SEALED_FILE_LINK_SECONDS * SECOND_MS).toISOString();
  const links = await Promise.all(
    rows.map(async ({ id: file, key }) => ({ file, url: await linkTo(deps, key, now), expiresAt })),
  );
  return { links };
}

/** A link to an encrypted object, good for `SEALED_FILE_LINK_SECONDS`. */
export async function linkTo(deps: Deps, key: string, now: Date): Promise<string> {
  const { client, bucket } = deps.storage.media;
  const object = new GetObjectCommand({
    Bucket: bucket,
    Key: key,
    ResponseContentType: SEALED_TYPE,
    ResponseContentDisposition: 'attachment',
    ResponseCacheControl: 'private, no-store',
  });
  return getSignedUrl(client, object, {
    expiresIn: SEALED_FILE_LINK_SECONDS,
    signingDate: now,
  });
}
