import {
  activePeople,
  emitEvent,
  feedOpen,
  insertMessage,
  people,
  posts,
  selectMessagesByIds,
  users,
  visiblePost,
  visibleUser,
} from '@citizenrun/db';
import type { AttachmentKind, Db, Tx } from '@citizenrun/db';
import {
  ApiError,
  MESSAGE_ID_MAX_AGE_HOURS,
  MESSAGE_ID_MAX_FUTURE_MINUTES,
  NEW_CONVERSATIONS_PER_DAY,
  NEW_CONVERSATIONS_PER_DAY_NEW_ACCOUNT,
  SPAM_HITS_PER_DAY,
  assertNever,
  containsLink,
  decideContent,
  decideExisting,
  isNewAccount,
  normalizeMessageBody,
  startMode,
} from '@citizenrun/shared';
import type { ExistingResult, MessageInput, MessageView, SharedType } from '@citizenrun/shared';
import { messageMediaKeys } from '@citizenrun/shared/storage';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { enqueueOf, flagsOf } from '../../deps.ts';
import type { Deps } from '../../deps.ts';
import type { Viewer } from '../../middleware/session.ts';
import { matchKeywordLists } from '../moderation/text-gate.ts';
import { attachUpload, attachmentKindsNow, takeUpload } from '../rooms/attachments.ts';
import type { StartCounts } from './queries.ts';
import { helpGateOf, helpThreadFacts, requestCounts } from './queries.ts';
import { buildMessageViews, loadConversationForViewer } from './read.ts';
import type { ConversationRow } from './read.ts';
import { refuseReadable } from './readable.ts';

// E-MSG-05 and the send core shared with E-MSG-02 (L-message-content, L-message-policy). Nothing
// here logs: never the body, the upload key, the keyword result or the shared item's id.

const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

// D-239: a lower-case version 7 uuid.
const MESSAGE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** A MessageInput with its body normalised once; absent parts are null. */
export type NormalisedMessage = {
  id: string;
  body: string | null;
  uploadKey: string | null;
  /** A video or a file, instead of `uploadKey`. */
  attachment?: { uploadId: string; fileName: string | undefined } | null;
  shared: { type: SharedType; id: string } | null;
};

/** The validated MessageInput with its body normalised once (MessageInputSchema outputs the raw body; E-MSG-02 and E-MSG-05 step 1). */
export function normaliseMessageInput(input: MessageInput): NormalisedMessage {
  return {
    id: input.id,
    // The schema refused a body that fails normalisation; a throw here is a fault (500).
    body: input.body === undefined ? null : normalizeMessageBody(input.body),
    uploadKey: input.uploadKey ?? null,
    attachment:
      input.attachmentUploadId === undefined
        ? null
        : { uploadId: input.attachmentUploadId, fileName: input.fileName },
    shared: input.shared === undefined ? null : { type: input.shared.type, id: input.shared.id },
  };
}

/** 400 invalid_request (fields.id = 'invalid_format') unless id is a lower-case version 7 uuid; 422 id_out_of_window unless its time is from 24 hours before to 5 minutes after now, both bounds inclusive. */
export function checkMessageId(id: string, now: Date): void {
  if (!MESSAGE_ID.test(id)) {
    throw new ApiError('invalid_request', { fields: { id: 'invalid_format' } });
  }
  // The first 48 bits are the Unix time in milliseconds.
  const at = parseInt(id.replaceAll('-', '').slice(0, 12), 16);
  const nowMs = now.getTime();
  if (
    at < nowMs - MESSAGE_ID_MAX_AGE_HOURS * HOUR_MS ||
    at > nowMs + MESSAGE_ID_MAX_FUTURE_MINUTES * MINUTE_MS
  ) {
    throw new ApiError('id_out_of_window');
  }
}

/** The existing row for a client id, read by primary key (no body column), or null. */
export async function findExistingMessage(
  db: Db | Tx,
  id: string,
): Promise<{ id: string; conversationId: string; senderId: string } | null> {
  // index: messages_pkey
  const [row] = await db.execute<{ id: string; conversationId: string; senderId: string }>(
    sql`select id, conversation_id as "conversationId", sender_id as "senderId"
        from messages where id = ${id}::uuid`,
    'objects',
  );
  return row ?? null;
}

/** Thrown inside the send transaction when the id exists after all (a concurrent repeat); the caller rolls back and answers the repeat. */
export class ConcurrentRepeatError extends Error {
  override readonly name = 'ConcurrentRepeatError';

  constructor() {
    super('The message id was written by a concurrent request.');
  }
}

/**
 * The repeat check (D-239): null when no message has the id; the conversation as the viewer sees it when the
 * viewer sent it into the addressed conversation; 404 when that conversation is no longer visible;
 * 409 id_conflict for any other row, with nothing about it.
 */
export async function findRepeat(
  deps: Deps,
  viewer: Viewer,
  id: string,
  addressedConversationId: string | null,
): Promise<ConversationRow | null> {
  const existing = await findExistingMessage(deps.db, id);
  if (existing === null) {
    return null;
  }
  if (existing.senderId !== viewer.userId || existing.conversationId !== addressedConversationId) {
    throw new ApiError('id_conflict');
  }
  const row = await loadConversationForViewer(deps.db, {
    viewerId: viewer.userId,
    conversationId: existing.conversationId,
    forUpdate: false,
  });
  if (row === null) {
    throw new ApiError('not_found');
  }
  return row;
}

/** Under the conversation lock: the id written meanwhile by another request ends this attempt. */
export async function assertNotWrittenMeanwhile(tx: Tx, id: string): Promise<void> {
  if ((await findExistingMessage(tx, id)) !== null) {
    throw new ConcurrentRepeatError();
  }
}

/** 403 dms_paused when the dms_open switch is off; read through the server flag helper. */
export async function requireDmsOpen(deps: Deps): Promise<void> {
  if (!(await flagsOf(deps).isOn('dms_open'))) {
    throw new ApiError('dms_paused');
  }
}

/** 422 shared_item_unavailable for a post while the feed is not part of the app. */
export function requireShareable(shared: { type: SharedType; id: string } | null): void {
  if (shared?.type === 'post' && !feedOpen()) {
    throw new ApiError('shared_item_unavailable');
  }
}

/** The message as the viewer sees it now, built after commit. */
export async function messageViewFor(
  deps: Deps,
  viewerId: string,
  messageId: string,
): Promise<MessageView> {
  const rows = await selectMessagesByIds(deps.db, [messageId]);
  const [view] = await buildMessageViews(deps, { viewerId, rows });
  if (view === undefined) {
    throw new Error('A stored message has no view.');
  }
  return view;
}

/** The resulting conversation status and the state change a send makes. */
export type SendPlan = {
  resulting: 'active' | 'request';
  /** The conversation was made for this message. */
  created: boolean;
  stateChange: null | { status: 'active' | 'request'; requestedBy: string; clearMemberId: string };
};

/** The effect of an accepted send into an existing conversation (L-message-policy). */
export type ExistingEffect = Extract<ExistingResult, { ok: true }>['effect'];

/** Maps a decideExisting effect to the plan; the member who declined is the one whose history is cleared. */
export function planFromExisting(
  effect: ExistingEffect,
  viewerId: string,
  otherId: string,
): SendPlan {
  switch (effect) {
    case 'append_active':
      return { resulting: 'active', created: false, stateChange: null };
    case 'append_request':
      return { resulting: 'request', created: false, stateChange: null };
    case 'reset_to_request':
      // X-10, X-11: the recipient declined.
      return {
        resulting: 'request',
        created: false,
        stateChange: { status: 'request', requestedBy: viewerId, clearMemberId: otherId },
      };
    case 'restart_active':
      // X-14: the viewer declined.
      return {
        resulting: 'active',
        created: false,
        stateChange: { status: 'active', requestedBy: viewerId, clearMemberId: viewerId },
      };
    case 'restart_request':
      // X-15: the viewer declined.
      return {
        resulting: 'request',
        created: false,
        stateChange: { status: 'request', requestedBy: viewerId, clearMemberId: viewerId },
      };
    default:
      return assertNever(effect);
  }
}

/** Whole seconds until the daily start limits L-02, L-04 and L-06 clear; the larger when several hold, at least 1. */
export function startLimitRetryAfter(counts: StartCounts, senderIsNew: boolean, now: Date): number {
  const limit = senderIsNew ? NEW_CONVERSATIONS_PER_DAY_NEW_ACCOUNT : NEW_CONVERSATIONS_PER_DAY;
  const waits: number[] = [];
  if (counts.conversationsStartedLast24h >= limit && counts.oldestStartedAt !== null) {
    waits.push(Math.ceil((counts.oldestStartedAt.getTime() + DAY_MS - now.getTime()) / SECOND_MS));
  }
  if (
    counts.hiddenOrBlockedLast24h >= SPAM_HITS_PER_DAY &&
    counts.thirdNewestHiddenOrBlockedAt !== null
  ) {
    waits.push(
      Math.ceil(
        (counts.thirdNewestHiddenOrBlockedAt.getTime() + DAY_MS - now.getTime()) / SECOND_MS,
      ),
    );
  }
  return Math.max(1, ...waits);
}

const sp = alias(posts, 'sp');
const spu = alias(users, 'spu');
const spp = alias(people, 'spp');
const su = alias(users, 'su');

/** Whether the shared item is available to the viewer at send time (L-message-content). */
async function sharedItemAvailable(
  tx: Tx,
  viewerId: string,
  shared: { type: SharedType; id: string },
): Promise<boolean> {
  const id = sql`${shared.id}::uuid`;
  let found: SQL;
  switch (shared.type) {
    case 'post':
      // index: posts_pkey; users_pkey
      found = sql`select 1 from ${posts} ${sp} join ${users} ${spu} on spu.id = sp.author_id
                  where sp.id = ${id} and ${visiblePost(viewerId, sp, spu)}`;
      break;
    case 'office':
      // index: offices_pkey
      found = sql`select 1 from offices where id = ${id} and retired_at is null`;
      break;
    case 'person':
      // index: people_pkey
      found = sql`select 1 from ${people} ${spp} where spp.id = ${id} and ${activePeople(spp)}`;
      break;
    case 'user':
      // index: users_pkey
      found = sql`select 1 from ${users} ${su}
                  where su.id = ${id} and ${visibleUser(viewerId, su)}
                    and su.onboarding_step = 'done'`;
      break;
    default:
      return assertNever(shared.type);
  }
  const [row] = await tx.execute<{ available: boolean }>(
    sql`select exists (${found}) as available`,
    'objects',
  );
  return row?.available === true;
}

/** Locks and consumes the viewer's unused message photo upload; 422 upload_invalid otherwise. */
async function consumeUpload(tx: Tx, viewerId: string, key: string): Promise<string> {
  // index: uploads_key_key
  const [upload] = await tx.execute<{ id: string }>(
    sql`select id from uploads
        where key = ${key} and user_id = ${viewerId}::uuid and purpose = 'message'
          and kind = 'photo' and consumed_at is null and object_deleted_at is null
        for update`,
    'objects',
  );
  // Another user's key, a consumed key, a post or avatar key, a video, a removed object (D-248).
  if (upload === undefined) {
    throw new ApiError('upload_invalid');
  }
  // index: uploads_pkey
  await tx.execute(sql`update uploads set consumed_at = now() where id = ${upload.id}::uuid`);
  return upload.id;
}

/**
 * What may go between two people now besides text; a photo goes with `uploadKey`. Read before the
 * transaction opens: the switch may take a connection of its own.
 */
export async function directKinds(
  deps: Deps,
  message: NormalisedMessage,
): Promise<readonly AttachmentKind[]> {
  if ((message.attachment ?? null) === null) {
    return [];
  }
  return (await attachmentKindsNow(deps)).filter((kind) => kind !== 'photo');
}

/** 03d 6.0.1 steps 1 to 8 inside tx, after the caller locked the conversation row and decided the plan. */
export async function runSendCore(
  tx: Tx,
  deps: Deps,
  input: {
    viewer: Viewer;
    conversationId: string;
    otherId: string;
    plan: SendPlan;
    message: NormalisedMessage;
    /** From `directKinds`. */
    kinds: readonly AttachmentKind[];
    now: Date;
  },
): Promise<{ status: 'processing' | 'sent' | 'hidden' }> {
  const { viewer, conversationId, otherId, plan, message, kinds, now } = input;
  const { id, body, uploadKey, attachment = null, shared } = message;
  const viewerId = viewer.userId;
  const c = sql`${conversationId}::uuid`;

  // 0. A repeat under the lock; then whether readable messages are still taken.
  await assertNotWrittenMeanwhile(tx, id);
  await refuseReadable(tx);

  // 1. Content (L-message-content). The keyword filter runs on request messages only.
  const bodyHasLink = body !== null && containsLink(body);
  const keywordHit =
    plan.resulting === 'request' && body !== null && matchKeywordLists(body) !== null;
  const content = decideContent({
    resulting: plan.resulting,
    hasBody: body !== null,
    hasPhoto: uploadKey !== null || attachment !== null,
    hasShared: shared !== null,
    bodyHasLink,
    senderIsNew: isNewAccount(viewer.createdAt, now),
    keywordHit,
  });
  if (!content.ok) {
    throw new ApiError(content.code);
  }
  const status = content.status;

  // 2. The photo.
  const uploadId = uploadKey === null ? null : await consumeUpload(tx, viewerId, uploadKey);
  const taken =
    attachment === null
      ? null
      : await takeUpload(tx, {
          senderId: viewerId,
          ...attachment,
          kinds,
          now,
        });

  // 3. The shared item.
  if (shared !== null && !(await sharedItemAvailable(tx, viewerId, shared))) {
    throw new ApiError('shared_item_unavailable');
  }

  // 4. The reset or restart of a declined conversation (X-10, X-11, X-14, X-15).
  if (plan.stateChange !== null) {
    const change = plan.stateChange;
    // index: conversations_pkey
    await tx.execute(
      sql`update conversations
          set status = ${change.status}, declined_at = null,
              requested_by = ${change.requestedBy}::uuid
          where id = ${c}`,
    );
    // index: conversation_members_pkey; messages_thread
    await tx.execute(
      sql`update conversation_members
          set cleared_at = (select max(created_at) from messages where conversation_id = ${c})
          where conversation_id = ${c} and user_id = ${change.clearMemberId}::uuid`,
    );
  }

  // 5. The insert, through the message-body module; created_at takes the database default.
  const inserted = await insertMessage(tx, {
    id,
    conversationId,
    senderId: viewerId,
    body,
    uploadId: taken?.id ?? uploadId,
    mediaKey:
      taken !== null
        ? taken.keys.object
        : uploadId === null
          ? null
          : messageMediaKeys(conversationId, id).full,
    sharedType: shared?.type ?? null,
    sharedId: shared?.id ?? null,
    status,
  });
  if (!inserted.inserted) {
    throw new ConcurrentRepeatError();
  }
  if (taken !== null) {
    await attachUpload(deps, tx, {
      upload: taken,
      message: { messageId: id },
      heldBy: null,
      now,
    });
  }

  // 6. The sender's own read marker.
  // index: conversation_members_pkey
  await tx.execute(
    sql`update conversation_members set last_read_id = greatest(last_read_id, ${id}::uuid)
        where conversation_id = ${c} and user_id = ${viewerId}::uuid`,
  );

  // 7. Events E-01 to E-03.
  await emitEvent(tx, { u: viewerId, t: 'message', c: conversationId, m: id });
  await emitEvent(tx, { u: viewerId, t: 'unread' });
  if (status === 'sent' || status === 'hidden') {
    if (plan.resulting === 'active') {
      await emitEvent(tx, { u: otherId, t: 'message', c: conversationId, m: id });
    } else {
      await emitEvent(tx, { u: otherId, t: 'request', c: conversationId });
    }
    await emitEvent(tx, { u: otherId, t: 'unread' });
  }

  // 8. Jobs, in this transaction. J-notify.push applies the push checks when it runs.
  const enqueue = enqueueOf(deps);
  if (uploadId !== null) {
    await enqueue('media.process.image', { target: 'message', messageId: id }, { tx });
  }
  if (plan.resulting === 'active' && (plan.created || plan.stateChange !== null)) {
    // The conversation is active from this message on, which happens once.
    await enqueue(
      'notify.event',
      { event: 'chat_started', conversationId, userId: otherId },
      { tx },
    );
  }
  if (status === 'sent' && plan.resulting === 'active') {
    await enqueue(
      'notify.push',
      { kind: 'message', messageId: id, recipientId: otherId, sessionIds: null },
      { tx },
    );
  }
  return { status };
}

/** The help gate of an existing conversation for the send core (L-help-thread, X-04); false unless it is active. */
export async function existingHelpGate(
  tx: Tx,
  viewerId: string,
  pair: { conversationId: string; otherId: string; status: 'active' | 'request' | 'declined' },
): Promise<boolean> {
  if (pair.status !== 'active') {
    return false;
  }
  const facts = await helpThreadFacts(tx, viewerId, [
    { conversationId: pair.conversationId, otherId: pair.otherId },
  ]);
  return helpGateOf(pair.status, facts.get(pair.conversationId));
}

/** E-MSG-05: one message into a conversation the viewer sees; 201 for a new message, 200 for a repeat. */
export async function sendMessage(
  deps: Deps,
  viewer: Viewer,
  conversationId: string,
  input: MessageInput,
): Promise<{ httpStatus: 200 | 201; message: MessageView }> {
  const viewerId = viewer.userId;
  const message = normaliseMessageInput(input);
  const now = deps.clock.now();
  checkMessageId(message.id, now);
  for (let attempt = 0; ; attempt += 1) {
    // D-239: a repeat is answered before every other check.
    if ((await findRepeat(deps, viewer, message.id, conversationId)) !== null) {
      return { httpStatus: 200, message: await messageViewFor(deps, viewerId, message.id) };
    }
    await refuseReadable(deps.db);
    await requireDmsOpen(deps);
    requireShareable(message.shared);
    const kinds = await directKinds(deps, message);
    try {
      await deps.db.transaction(async (tx) => {
        const row = await loadConversationForViewer(tx, {
          viewerId,
          conversationId,
          forUpdate: true,
        });
        if (row === null) {
          throw new ApiError('not_found');
        }
        // A request that waited on the lock behind its own twin answers as the repeat.
        await assertNotWrittenMeanwhile(tx, message.id);
        const counted =
          row.status === 'active' ? 0 : ((await requestCounts(tx, [row.id])).get(row.id) ?? 0);
        const helpGate = await existingHelpGate(tx, viewerId, {
          conversationId: row.id,
          otherId: row.other.userId,
          status: row.status,
        });
        const decided = decideExisting({
          dmsOpen: true,
          visible: true,
          status: row.status,
          viewerIsRequester: row.requestedBy === viewerId,
          declinedAt: row.declinedAt,
          now,
          requesterMessagesSinceStart: counted,
          startModeForViewer: startMode(row.other.dmPolicy, row.other.followsViewer),
          helpGate,
          viaStart: false,
        });
        if (!decided.ok) {
          throw new ApiError(decided.code);
        }
        await runSendCore(tx, deps, {
          viewer,
          conversationId: row.id,
          otherId: row.other.userId,
          plan: planFromExisting(decided.effect, viewerId, row.other.userId),
          message,
          kinds,
          now,
        });
      });
    } catch (error) {
      if (error instanceof ConcurrentRepeatError && attempt === 0) {
        continue;
      }
      if (error instanceof ConcurrentRepeatError) {
        throw new Error('A concurrent repeat was not found on the second look.');
      }
      throw error;
    }
    return { httpStatus: 201, message: await messageViewFor(deps, viewerId, message.id) };
  }
}
