import {
  RoomMemberChangedError,
  activePeople,
  countDiscussionMessages,
  emitRoomChange,
  findSentRoomMessage,
  flagRoomMessage,
  insertRoomMessage,
  insertWaitingRoomMessage,
  lockRoom,
  people,
  readWriteFacts,
  selectRoomExcerpts,
  selectRoomMessage,
  tellMessage,
} from '@citizenrun/db';
import type { AttachmentKind, Db, Tx, WriteFacts } from '@citizenrun/db';
import {
  ApiError,
  DISCUSSION_MESSAGES_PER_DAY_NEW_ACCOUNT,
  DISCUSS_LOCK_MS,
  containsLink,
  isNewAccount,
  newId,
  normalizeMessageBody,
} from '@citizenrun/shared';
import type { RoomMessageInput, RoomMessageView, SendState } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { enqueueOf } from '../../deps.ts';
import type { Deps } from '../../deps.ts';
import { countInTurn } from '../limits/daily-limits.ts';
import { refuseReadableInGroup } from '../messages/readable.ts';
import { matchKeywordLists } from '../moderation/text-gate.ts';
import type { KeywordListName } from '../moderation/text-gate.ts';
import { attachUpload, attachmentKindsNow, takeUpload } from './attachments.ts';
import { roomIdOf } from './doors.ts';
import { atRoom, roomTransaction } from './enter.ts';
import { readerLine, roomGateOf } from './gate.ts';
import { openAsMember, readStanding, refusalOf, slowModeEnd } from './member.ts';
import type { OpenedRoom, RoomStanding } from './member.ts';
import { buildRoomMessageViews } from './views.ts';

// Sending into a room. Everything that can be refused is refused before the room is locked; under the
// lock the membership, the state of the room and a sanction are looked at once more, because each of
// them changes under the same lock. Nothing here logs: never the text, the key or what it hit.

const SECOND_MS = 1000;
const DAY_MS = 24 * 60 * 60 * SECOND_MS;

type Sender = { userId: string; createdAt: Date };

type Refusal = Extract<SendState, { can: false }>;

function refusalError(refusal: Refusal): ApiError {
  switch (refusal.reason) {
    case 'paused':
      return new ApiError('room_paused');
    case 'restricted':
      return new ApiError('room_restricted');
    case 'read_only':
    case 'archived':
    case 'moved':
      return new ApiError('room_read_only');
  }
}

function waitSeconds(until: Date, now: Date): number {
  return Math.max(1, Math.ceil((until.getTime() - now.getTime()) / SECOND_MS));
}

/** What the state of the room and of the sender forbid now. */
function requireMayWrite(
  facts: WriteFacts | null,
  standing: RoomStanding,
  epoch: number,
  now: Date,
): asserts facts is WriteFacts {
  if (facts === null || facts.state === 'hidden') {
    throw new ApiError('not_found');
  }
  if (facts.epoch !== epoch) {
    throw new ApiError('membership_changed');
  }
  const refusal = refusalOf(facts, standing);
  if (refusal !== null) {
    throw refusalError(refusal);
  }
  const free = slowModeEnd(facts, now);
  if (free !== null) {
    throw new ApiError('slow_mode', { retryAfterSeconds: waitSeconds(free, now) });
  }
}

const p = alias(people, 'p');

/** Whether a record that is shared has a public page. */
async function isPublicRecord(
  db: Db,
  shared: { type: 'office' | 'person'; id: string },
): Promise<boolean> {
  const id = sql`${shared.id}::uuid`;
  // index: offices_pkey, people_pkey
  const found =
    shared.type === 'office'
      ? sql`select 1 from offices where id = ${id} and retired_at is null`
      : sql`select 1 from ${people} ${p} where p.id = ${id} and ${activePeople(p)}`;
  const [row] = await db.execute<{ open: boolean }>(
    sql`select exists (${found}) as open`,
    'objects',
  );
  return row?.open === true;
}

/** The messages of a new account in all discussions of the last day. It is the sender's turn. */
async function requireWordsLeft(tx: Tx, sender: Sender, now: Date): Promise<void> {
  const written = await countDiscussionMessages(tx, {
    userId: sender.userId,
    since: new Date(now.getTime() - DAY_MS),
  });
  if (written.count >= DISCUSSION_MESSAGES_PER_DAY_NEW_ACCOUNT) {
    const free = new Date((written.oldest ?? now).getTime() + DAY_MS);
    throw new ApiError('daily_limit_reached', { retryAfterSeconds: waitSeconds(free, now) });
  }
}

/** What the checks before the lock found. */
type Judged = {
  /** The word list that holds it. */
  heldBy: KeywordListName | null;
  /** Whom it answers; null for nobody else. */
  answered: string | null;
};

/** The checks of what is written, all before the room is locked. */
async function judge(
  deps: Deps,
  opened: OpenedRoom,
  sender: Sender,
  message: Pick<RoomMessageInput, 'shared' | 'uploadId'> & {
    body: string | null;
    replyToId: string | null;
  },
  now: Date,
): Promise<Judged> {
  const { facts } = opened;
  let answered: string | null = null;
  const { body, replyToId, shared, uploadId } = message;
  const discussion = facts.kind === 'discussion';
  if (discussion && isNewAccount(sender.createdAt, now)) {
    if (uploadId !== undefined || (body !== null && containsLink(body))) {
      throw new ApiError('account_too_new');
    }
  }
  if (replyToId !== null) {
    const target = await selectRoomExcerpts(deps.db, sender.userId, [
      { id: replyToId, floor: facts.floor },
    ]);
    // A message of another room is as unknown here as one that is not there.
    const here = target.has(replyToId)
      ? await selectRoomMessage(
          deps.db,
          { roomId: opened.id, viewerId: sender.userId, floor: facts.floor },
          replyToId,
        )
      : null;
    if (here === null) {
      throw new ApiError('invalid_request', { fields: { replyToId: 'invalid_value' } });
    }
    const author = target.get(replyToId)?.senderId ?? null;
    answered = author === sender.userId ? null : author;
  }
  if (shared !== undefined && !(await isPublicRecord(deps.db, shared))) {
    throw new ApiError('shared_item_unavailable');
  }
  // The word lists look at discussions only; a group is private to its members.
  const heldBy = discussion && body !== null ? matchKeywordLists(body) : null;
  return { heldBy, answered };
}

/** The stored message as its author sees it. */
async function ownView(
  deps: Deps,
  opened: OpenedRoom,
  sender: Sender,
  messageId: string,
  now: Date,
): Promise<RoomMessageView> {
  const { kind, role, floor } = opened.facts;
  const reader = { roomId: opened.id, viewerId: sender.userId, floor };
  const row = await selectRoomMessage(deps.db, reader, messageId);
  const [view] =
    row === null ? [] : await buildRoomMessageViews(deps, { ...reader, kind, role, now }, [row]);
  if (view === undefined) {
    throw new Error('A stored message has no view.');
  }
  return view;
}

type Stored = { id: string; same: boolean };

/** What was looked at before the room is locked. */
type Prepared = Judged & {
  opened: OpenedRoom;
  kinds: readonly AttachmentKind[];
};

/**
 * Stores one message; the same key with the same content is answered with the stored one. Only the
 * storing stands in the line of the room: what is asked before and after it holds nobody else up.
 */
export async function sendRoomMessage(
  deps: Deps,
  input: { sender: Sender; id: string; message: RoomMessageInput; now: Date },
): Promise<{ httpStatus: 200 | 201; message: RoomMessageView }> {
  const { sender, message, now } = input;
  const viewerId = sender.userId;
  const roomId = roomIdOf(input.id);
  const { sendKey, shared, uploadId } = message;
  const body = message.body === undefined ? null : normalizeMessageBody(message.body);
  const replyToId = message.replyToId ?? null;
  const content: Content = {
    roomId,
    senderId: viewerId,
    sendKey,
    body,
    replyToId,
    shared: shared ?? null,
    uploadId: uploadId ?? null,
  };
  const inOwnLine = <T>(work: () => Promise<T>): Promise<T> =>
    atRoom(deps, 'send', readerLine(viewerId), work);
  const viewed = async (opened: OpenedRoom, stored: Stored) => {
    if (!stored.same) {
      throw new ApiError('id_conflict');
    }
    return {
      httpStatus: 200 as const,
      message: await ownView(deps, opened, sender, stored.id, now),
    };
  };

  const before = await inOwnLine(async () => {
    const opened = await openAsMember(deps, { viewerId, id: roomId, now });
    // Before every other check: what is stored is stored, whatever has changed since.
    const stored = await findSentRoomMessage(deps.db, content);
    if (stored !== null) {
      return { answer: await viewed(opened, stored) };
    }
    requireMayWrite(opened.facts, opened.standing, message.epoch, now);
    if (opened.facts.kind === 'group') {
      await refuseReadableInGroup(deps.db);
    }
    const judged = await judge(deps, opened, sender, { body, replyToId, shared, uploadId }, now);
    const kinds = uploadId === undefined ? [] : await attachmentKindsNow(deps);
    return { ready: { opened, kinds, ...judged } };
  });
  if (before.answer !== undefined) {
    return before.answer;
  }
  const { ready } = before;
  const id = newId();
  const repeated = await atRoom(deps, 'send', roomGateOf(deps.db).ofRoom(roomId), () =>
    storeMessage(deps, { id, sender, content, message, now }, ready),
  );
  return inOwnLine(async () =>
    repeated !== null
      ? viewed(ready.opened, repeated)
      : { httpStatus: 201, message: await ownView(deps, ready.opened, sender, id, now) },
  );
}

type Content = Parameters<typeof findSentRoomMessage>[1];

/** Stores the message under the lock of its room; the stored one when its key was there already. */
async function storeMessage(
  deps: Deps,
  input: { id: string; sender: Sender; content: Content; message: RoomMessageInput; now: Date },
  { opened, heldBy, answered, kinds }: Prepared,
): Promise<Stored | null> {
  const { id, sender, content, message, now } = input;
  const { roomId, senderId, replyToId } = content;
  const { epoch, uploadId } = message;
  const status = heldBy === null ? 'sent' : 'held';
  const counted = opened.facts.kind === 'discussion' && isNewAccount(sender.createdAt, now);
  try {
    return await roomTransaction(deps, DISCUSS_LOCK_MS, async (tx) => {
      if (counted) {
        await countInTurn(tx, senderId);
      }
      if (!(await lockRoom(tx, roomId))) {
        throw new ApiError('not_found');
      }
      const twin = await findSentRoomMessage(tx, content);
      if (twin !== null) {
        return twin;
      }
      const facts = await readWriteFacts(tx, { roomId, userId: senderId, now });
      requireMayWrite(facts, await readStanding(tx, opened.door, now), epoch, now);
      if (facts.kind === 'group') {
        await refuseReadableInGroup(tx);
      }
      if (counted) {
        await requireWordsLeft(tx, sender, now);
      }
      if (uploadId !== undefined) {
        const { fileName } = message;
        const upload = await takeUpload(tx, {
          senderId,
          uploadId,
          fileName,
          kinds,
          now,
        });
        // The name of a file is read by the others as the text is.
        const nameHeldBy =
          facts.kind === 'discussion' && upload.name !== null
            ? matchKeywordLists(upload.name)
            : null;
        // It gets its place, and the others hear of it, once what it carries has been looked at.
        await insertWaitingRoomMessage(tx, { ...content, id, epoch, now });
        await attachUpload(deps, tx, {
          upload,
          message: { roomMessageId: id },
          heldBy: heldBy ?? nameHeldBy,
          now,
        });
        return null;
      }
      await insertRoomMessage(tx, { ...content, id, epoch, status, now });
      await emitRoomChange(tx, roomId, { answered: status === 'sent' ? answered : null });
      if (heldBy !== null) {
        await flagRoomMessage(tx, { messageId: id, source: 'keyword', label: heldBy, now });
      }
      if (status === 'sent') {
        await tellMessage(enqueueOf(deps), tx, {
          roomId,
          messageId: id,
          kind: facts.kind,
          isReply: replyToId !== null,
        });
      }
      return null;
    });
  } catch (error) {
    if (error instanceof RoomMemberChangedError) {
      throw new ApiError('membership_changed');
    }
    throw error;
  }
}
