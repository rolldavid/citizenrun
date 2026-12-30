import { randomUUID } from 'node:crypto';
import { GetObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import {
  insertAttachment,
  readAttachmentNames,
  readOpenAttachments,
  selectAttachments,
} from '@citizenrun/db';
import type { AttachmentKind, OpenAttachment, Tx } from '@citizenrun/db';
import {
  ATTACHMENT_LINK_SECONDS,
  ApiError,
  FILE_CONTENT_TYPES,
  fileNameOf,
  newId,
} from '@citizenrun/shared';
import type {
  AttachmentLinksBody,
  AttachmentLinksResponse,
  ChatAttachment,
  JobName,
} from '@citizenrun/shared';
import { chatAttachmentKeys } from '@citizenrun/shared/storage';
import { sql } from 'drizzle-orm';
import { enqueueOf, flagsOf } from '../../deps.ts';
import type { Deps } from '../../deps.ts';
import type { KeywordListName } from '../moderation/text-gate.ts';

// The photo, video or file of a chat message. Whether somebody may open one is asked anew for every
// link, and a link lives a short time. Nothing here logs: never a name, a key or a link.

const SECOND_MS = 1000;

type Links = AttachmentLinksResponse['links'];
type Variant = Links[number]['variant'];

/** What each message carries, as its reader sees it. */
export async function attachmentViews(
  deps: Deps,
  of: 'room' | 'direct',
  messageIds: readonly string[],
): Promise<ReadonlyMap<string, ChatAttachment>> {
  return selectAttachments(deps.db, of, messageIds);
}

/** The kinds that may be sent now. Files and videos have a switch of their own. */
export async function attachmentKindsNow(deps: Deps): Promise<AttachmentKind[]> {
  const files = await flagsOf(deps).isOn('room_files_open');
  return files ? ['photo', 'video', 'file'] : ['photo'];
}

/** An upload that is now one message's. */
export type TakenUpload = {
  id: string;
  kind: AttachmentKind;
  contentType: string;
  bytes: number;
  /** The tidied name of a file; null for a photo or a video. */
  name: string | null;
  keys: ReturnType<typeof chatAttachmentKeys>;
};

/** The message an attachment belongs to: of a room, or between two people. */
type MessageRef = { roomMessageId: string } | { messageId: string };

/** Takes an upload of the sender for one message, once and for ever. */
export async function takeUpload(
  tx: Tx,
  input: {
    senderId: string;
    uploadId: string;
    fileName: string | undefined;
    kinds: readonly AttachmentKind[];
    now: Date;
  },
): Promise<TakenUpload> {
  const { senderId, uploadId, now } = input;
  // index: uploads_pkey
  const [upload] = await tx.execute<{ kind: AttachmentKind; contentType: string; bytes: string }>(
    sql`update uploads set consumed_at = ${now.toISOString()}::timestamptz
        where id = ${uploadId}::uuid and user_id = ${senderId}::uuid and purpose = 'chat'
          and consumed_at is null and object_deleted_at is null and discarded_at is null
        returning kind, content_type as "contentType", declared_bytes as bytes`,
    'objects',
  );
  if (upload === undefined) {
    throw new ApiError('upload_invalid');
  }
  const { kind } = upload;
  if (!input.kinds.includes(kind)) {
    throw new ApiError('attachment_not_allowed');
  }
  const fileType = FILE_CONTENT_TYPES.find((type) => type === upload.contentType);
  return {
    id: uploadId,
    kind,
    contentType: upload.contentType,
    bytes: Number(upload.bytes),
    keys: chatAttachmentKeys(randomUUID(), kind),
    name: fileType === undefined ? null : fileNameOf(input.fileName, fileType),
  };
}

const PROCESS_QUEUES = {
  photo: 'media.process.image',
  video: 'media.process.video',
  file: 'media.process.file',
} as const satisfies Record<AttachmentKind, JobName>;

/** Puts an upload on the message that was just stored and has it looked at; then the message is shown. */
export async function attachUpload(
  deps: Deps,
  tx: Tx,
  input: { upload: TakenUpload; message: MessageRef; heldBy: KeywordListName | null; now: Date },
): Promise<void> {
  const { upload, message, now } = input;
  const { kind } = upload;
  const id = newId();
  await insertAttachment(tx, {
    id,
    message,
    uploadId: upload.id,
    kind,
    keys: upload.keys,
    name: upload.name,
    contentType: upload.contentType,
    sizeBytes: upload.bytes,
    now,
  });
  await enqueueOf(deps)(
    PROCESS_QUEUES[kind],
    { target: 'chat', attachmentId: id, heldBy: input.heldBy },
    { tx },
  );
}

/** The object of one variant, and how it is served; null when the attachment has no such object. */
function servedAs(
  attachment: OpenAttachment,
  variant: Variant,
): { key: string; contentType: string; seconds: number } | null {
  const { kind, objectKey, thumbKey, posterKey } = attachment;
  const image = { contentType: 'image/jpeg', seconds: ATTACHMENT_LINK_SECONDS.image };
  if (variant !== 'full') {
    const key = variant === 'thumb' ? thumbKey : posterKey;
    return key === null ? null : { key, ...image };
  }
  switch (kind) {
    case 'photo':
      return { key: objectKey, ...image };
    case 'video':
      return { key: objectKey, contentType: 'video/mp4', seconds: ATTACHMENT_LINK_SECONDS.video };
    case 'file':
      // Never the type of the file: nothing opens it but the person who saved it.
      return {
        key: objectKey,
        contentType: 'application/octet-stream',
        seconds: ATTACHMENT_LINK_SECONDS.file,
      };
  }
}

/** A name for a saved file: plain letters for old programs, and the name itself for the others. */
function savedAs(name: string): string {
  const plain = name.replace(/[^\x20-\x7e]|["\\%]/gu, '_');
  const exact = encodeURIComponent(name).replace(
    /['()*]/gu,
    (sign) => `%${sign.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `attachment; filename="${plain}"; filename*=UTF-8''${exact}`;
}

/** A link for each item the viewer may open now. The others are left out, without a reason. */
export async function attachmentLinks(
  deps: Deps,
  input: { viewerId: string; items: AttachmentLinksBody['items']; now: Date },
): Promise<AttachmentLinksResponse> {
  const { viewerId, items, now } = input;
  const open = await readOpenAttachments(deps.db, {
    viewerId,
    ids: items.map(({ attachmentId }) => attachmentId),
    now,
  });
  const names = await readAttachmentNames(
    deps.db,
    [...open.values()].flatMap(({ id, kind }) => (kind === 'file' ? [id] : [])),
  );
  const { client, bucket } = deps.storage.media;
  const links: Links = [];
  for (const { attachmentId, variant } of items) {
    const attachment = open.get(attachmentId);
    const served = attachment === undefined ? null : servedAs(attachment, variant);
    if (attachment === undefined || served === null) {
      continue;
    }
    const url = await getSignedUrl(
      client,
      new GetObjectCommand({
        Bucket: bucket,
        Key: served.key,
        ResponseContentType: served.contentType,
        // A picture may be drawn again from the reader's own device; a file is not kept on the way.
        ResponseCacheControl:
          attachment.kind === 'file'
            ? 'private, no-store'
            : `private, max-age=${String(served.seconds)}`,
        ...(attachment.kind === 'file'
          ? { ResponseContentDisposition: savedAs(names.get(attachment.id) ?? 'file') }
          : {}),
      }),
      { expiresIn: served.seconds, signingDate: now },
    );
    links.push({
      attachmentId,
      variant,
      url,
      expiresAt: new Date(now.getTime() + served.seconds * SECOND_MS).toISOString(),
    });
  }
  return { links };
}
