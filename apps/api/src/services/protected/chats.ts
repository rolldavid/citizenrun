import { visibleTo } from '@citizenrun/db';
import type { Tx } from '@citizenrun/db';
import {
  noteDeviceSeen,
  noteFetched,
  noteInvitationTaken,
  peopleAmong,
  readEnvelopes,
  readInvitation,
  readMessagePlace,
  readPeople,
  readQueueOfDevice,
  readQueues,
  removeText,
} from '@citizenrun/messaging/server/protected';
import type {
  ActiveDevice,
  ChatOf,
  QueueOfDevice,
  StartIn,
} from '@citizenrun/messaging/server/protected';
import * as wire from '@citizenrun/messaging/schemas/protected';
import { ApiError } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { flagsOf } from '../../deps.ts';
import type { Deps } from '../../deps.ts';
import { decodeCursor, encodeCursor } from '../../lib/cursor.ts';
import type { Viewer } from '../../middleware/session.ts';
import { countInTurn } from '../limits/daily-limits.ts';
import { canStartConversation } from '../messages/lookup.ts';
import { decideNewPair } from '../messages/start.ts';
import { bytesOf, changeIn, idOf, startIn, textIn, textOf } from './bytes.ts';
import { requireDevice } from './devices.ts';
import { countInChat, countTextInGroup, movesSomebody } from './limits.ts';
import { noteArrived, refuseFilesInRequest } from './files.ts';
import { groupsOpen, protectedOf } from './host.ts';
import { deviceIdOf } from './own-device.ts';
import { countRead } from './reads.ts';
import { refusedInChat, writeProtected } from './refusals.ts';
import { refuseTurnedAway } from './reports.ts';
import { sayable } from './sayable.ts';
import { keepLargePieces, linkOfPiece } from './trees.ts';
import type {
  ProtectedChangeBody,
  ProtectedChatBody,
  ProtectedEnvelopes,
  ProtectedFetchBody,
  ProtectedFetchedBody,
  ProtectedInvitation,
  ProtectedMessageState,
  ProtectedPeople,
  ProtectedQueue,
  ProtectedQueuePage,
  ProtectedStartBody,
  ProtectedTextBody,
} from './wire.ts';

// Protected chats: who is in them and what waits there. Nothing here can read a text, and nothing here
// logs.

const PageCursorSchema = z.strictObject({ after: z.uuid() });

function queueAnswer(queue: QueueOfDevice): ProtectedQueue {
  const { id: chat, kind, conversationId, roomId, period, epoch, head, ended, lists } = queue;
  const { fetched, invitedAt, isRequest, rejoins } = queue;
  const { person, read, otherRead, cleared, isCleared } = queue;
  return {
    chat,
    kind,
    conversationId,
    roomId,
    period,
    epoch,
    head,
    ended,
    fetched,
    invitedAt,
    isRequest,
    person,
    read,
    otherRead,
    cleared,
    isCleared,
    lists,
    rejoins: rejoins.map((one) => ({ ...one, package: textOf(one.package) })),
  };
}

const QueueSchema = wire.ProtectedQueueSchema;
const PeopleSchema = wire.ProtectedPeopleSchema.unwrap();

/**
 * Of these chats those the API can say. A device that asks to be let in again is left out by itself, so
 * that nobody makes a chat go from the other one's list by asking.
 */
async function sayableQueues(
  deps: Deps,
  queues: readonly ProtectedQueue[],
): Promise<ProtectedQueue[]> {
  const chats: ProtectedQueue[] = [];
  for (const queue of queues) {
    const { chat, rejoins } = queue;
    const { element } = QueueSchema.shape.rejoins;
    chats.push({
      ...queue,
      rejoins: await sayable(deps, 'device', element, rejoins, () => chat),
    });
  }
  return sayable(deps, 'chat', QueueSchema, chats, ({ chat }) => chat);
}

export async function listQueues(
  deps: Deps,
  viewer: Viewer,
  cursor: string | undefined,
): Promise<ProtectedQueuePage> {
  const accountId = viewer.userId;
  const deviceId = await deviceIdOf(deps.db, viewer);
  await deps.db.transaction((tx) => noteDeviceSeen(tx, deviceId, deps.clock.now()));
  const after = cursor === undefined ? null : decodeCursor(PageCursorSchema, cursor).after;
  const { queues, next, moreRequests } = await readQueues(deps.db, {
    accountId,
    deviceId,
    after,
    sees: visibleTo,
  });
  return {
    queues: await sayableQueues(deps, queues.map(queueAnswer)),
    nextCursor: next === null ? null : encodeCursor(PageCursorSchema, { after: next }),
    moreRequests,
  };
}

async function queueFor(tx: Tx, device: ActiveDevice, queueId: string): Promise<ProtectedQueue> {
  const { accountId, id: deviceId } = device;
  const queue = await readQueueOfDevice(tx, { accountId, deviceId, queueId, sees: visibleTo });
  if (queue === null) {
    throw new ApiError('not_found');
  }
  return queueAnswer(queue);
}

/** With whom a new chat is, and whether the viewer may begin it. */
async function chatOf(
  deps: Deps,
  tx: Tx,
  viewer: Viewer,
  body: Pick<ProtectedChatBody, 'kind' | 'person' | 'room'>,
  now: Date,
): Promise<ChatOf> {
  if (body.kind === 'own') {
    return { kind: 'own' };
  }
  const { person, room } = body;
  if (body.kind === 'group' && room !== null) {
    if (!(await groupsOpen(deps))) {
      throw new ApiError('protected_paused');
    }
    return { kind: 'group', room };
  }
  if (person === null) {
    throw new ApiError('invalid_request');
  }
  const viewerId = viewer.userId;
  const { recipient, policy, mode, recipientFollowsSender } = await canStartConversation(tx, {
    viewerId,
    recipientId: person,
  });
  if (recipient === 'self') {
    throw new ApiError('cannot_message_self');
  }
  if (policy === null || mode === null) {
    throw new ApiError('not_found');
  }
  return {
    kind: 'dm',
    person,
    mode,
    inTurn: () => countInTurn(tx, viewerId),
    mayStart: async () => {
      const facts = { policy, recipientFollowsSender };
      const begins = await decideNewPair(tx, { viewer, facts, now });
      if (begins === 'request') {
        await refuseTurnedAway(tx, viewerId, now);
      }
      return begins;
    },
  };
}

/**
 * Moves the conversation of a chat of two, or the chat of a group, to the time of its newest text, so that
 * the lists show it. Only the time: neither the message nor who sent it. The same text sent again moves
 * nothing.
 */
async function noteTextTime(tx: Tx, queueId: string): Promise<void> {
  // index: chat_queues_pkey, chat_envelopes_pkey, conversations_pkey
  await tx.execute<never>(
    sql`update conversations c set last_message_at = greatest(c.last_message_at, e.created_at)
        from chat_queues q
        join chat_envelopes e on e.queue_id = q.id and e.place = q.last_text
        where q.id = ${queueId}::uuid and c.id = q.conversation_id`,
  );
  // index: chat_queues_pkey, chat_envelopes_pkey
  await tx.execute<never>(
    sql`update chat_queues q set last_text_at = greatest(q.last_text_at, e.created_at)
        from chat_envelopes e
        where q.id = ${queueId}::uuid and q.room_id is not null
          and e.queue_id = q.id and e.place = q.last_text`,
  );
}

/**
 * Takes the conversation out of this person's lists, unless a text came after what they deleted: by the
 * time of the newest text, so that the next one brings it back.
 */
async function noteClearedTime(tx: Tx, queueId: string, accountId: string): Promise<void> {
  // index: chat_queues_pkey, chat_people_pkey, conversations_pkey, conversation_members_pkey
  await tx.execute<never>(
    sql`update conversation_members m
        set cleared_at = c.last_message_at
              - case when q.last_text > p.cleared_place then interval '1 microsecond'
                     else interval '0' end
        from chat_queues q
        join chat_people p on p.queue_id = q.id and p.account_id = ${accountId}::uuid
        join conversations c on c.id = q.conversation_id
        where q.id = ${queueId}::uuid and c.last_message_at is not null
          and m.conversation_id = c.id and m.user_id = ${accountId}::uuid`,
  );
}

/** A new chat with its first group and text. When one is there already, the answer is that one. */
export async function startChat(
  deps: Deps,
  viewer: Viewer,
  body: ProtectedChatBody,
): Promise<ProtectedQueue> {
  const files = body.start.text?.files ?? [];
  return writeProtected(
    deps,
    async (tx, now) => {
      const device = await requireDevice(tx, viewer);
      const of = await chatOf(deps, tx, viewer, body, now);
      const start = await startIn(tx, deps, body.start, now);
      const { chat } = body;
      const started = await protectedOf(deps, viewer.userId).startChat(tx, {
        chat,
        of,
        device,
        start,
        now,
      });
      if (!started.ok && started.code !== 'exists') {
        throw refusedInChat(started, now);
      }
      await refuseFilesInRequest(tx, started.queue.id, files);
      await noteTextTime(tx, started.queue.id);
      return queueFor(tx, device, started.queue.id);
    },
    {
      viewer,
      body,
      before: async () => {
        await keepLargePieces(deps, body.start.invitation);
        await noteArrived(deps, viewer, files);
      },
    },
  );
}

/** 404 for somebody who is not in the chat, before anything they bring is stored. */
async function requireInChat(tx: Tx, viewer: Viewer, queueId: string): Promise<void> {
  if ((await peopleAmong(tx, { queueId, people: [viewer.userId] })).length === 0) {
    throw new ApiError('not_found');
  }
}

/** Whether nobody can write in the chat before its group has followed the lists of devices. */
async function isChangeDue(tx: Tx, queueId: string): Promise<boolean> {
  // index: chat_queues_pkey
  const [row] = await tx.execute<{ due: boolean }>(
    sql`select change_due <> 'no' as due from chat_queues where id = ${queueId}::uuid`,
    'objects',
  );
  return row?.due === true;
}

export async function startPeriod(
  deps: Deps,
  viewer: Viewer,
  id: string,
  body: ProtectedStartBody,
): Promise<ProtectedQueue> {
  const queueId = idOf(id);
  const files = body.text?.files ?? [];
  const late: { start?: StartIn } = {};
  const begun = writeProtected(
    deps,
    async (tx, now) => {
      const device = await requireDevice(tx, viewer);
      await requireInChat(tx, viewer, queueId);
      const start = await startIn(tx, deps, body, now);
      const started = await protectedOf(deps, viewer.userId).startPeriod(tx, {
        queueId,
        device,
        start,
        now,
      });
      if (!started.ok) {
        if (started.code === 'epoch_over') {
          late.start = start;
        }
        throw refusedInChat(started, now);
      }
      await refuseFilesInRequest(tx, queueId, files);
      const of = { chat: queueId, userId: viewer.userId, what: 'period' } as const;
      await countInChat(tx, deps.keyRing, of, now);
      await noteTextTime(tx, queueId);
      return queueFor(tx, device, queueId);
    },
    {
      viewer,
      body,
      before: async () => {
        await keepLargePieces(deps, body.invitation);
        await noteArrived(deps, viewer, files);
      },
    },
  );
  try {
    return await begun;
  } catch (error) {
    if (late.start !== undefined) {
      await holdForStart(deps, viewer, queueId, late.start);
    }
    throw error;
  }
}

/** In a transaction of its own, for the one that refused the start is taken back. */
async function holdForStart(
  deps: Deps,
  viewer: Viewer,
  queueId: string,
  start: StartIn,
): Promise<void> {
  const now = deps.clock.now();
  await deps.db.transaction(async (tx) => {
    const device = await requireDevice(tx, viewer);
    await protectedOf(deps, viewer.userId).holdForStart(tx, { queueId, device, start, now });
  });
}

export async function sendText(
  deps: Deps,
  viewer: Viewer,
  id: string,
  body: ProtectedTextBody,
): Promise<{ place: number; createdAt: string }> {
  const queueId = idOf(id);
  return writeProtected(
    deps,
    async (tx, now) => {
      const device = await requireDevice(tx, viewer);
      const text = textIn(body);
      const stored = await protectedOf(deps, viewer.userId).storeText(tx, {
        queueId,
        device,
        text,
        now,
      });
      if (!stored.ok) {
        throw refusedInChat(stored, now);
      }
      await refuseFilesInRequest(tx, queueId, body.files);
      const of = { chat: queueId, userId: viewer.userId, bytes: text.envelope.length };
      await countTextInGroup(tx, deps.keyRing, of, now);
      await noteTextTime(tx, queueId);
      return { place: stored.place, createdAt: stored.createdAt.toISOString() };
    },
    {
      viewer,
      body,
      before: () => noteArrived(deps, viewer, body.files),
    },
  );
}

export async function sendChange(
  deps: Deps,
  viewer: Viewer,
  id: string,
  body: ProtectedChangeBody,
): Promise<{ place: number }> {
  const queueId = idOf(id);
  return writeProtected(
    deps,
    async (tx, now) => {
      const device = await requireDevice(tx, viewer);
      await requireInChat(tx, viewer, queueId);
      const wasDue = await isChangeDue(tx, queueId);
      const moves = await movesSomebody(tx, queueId, body);
      const change = await changeIn(tx, deps, body, now);
      const stored = await protectedOf(deps, viewer.userId).storeChange(tx, {
        queueId,
        device,
        change,
        now,
      });
      if (!stored.ok) {
        throw refusedInChat(stored, now);
      }
      // One that had to come, because a list of devices moved, is never refused for its number: there are
      // no more of them than entries on the lists.
      if (!wasDue || (await isChangeDue(tx, queueId))) {
        const what = moves ? 'move' : 'change';
        const of = { chat: queueId, userId: viewer.userId, what } as const;
        await countInChat(tx, deps.keyRing, of, now);
      }
      return { place: stored.place };
    },
    { viewer, body, before: () => keepLargePieces(deps, body.invitation) },
  );
}

/** Takes an own text away for whoever has not fetched it. The answer tells nothing. */
export async function takeBack(
  deps: Deps,
  viewer: Viewer,
  id: string,
  body: { message: string; token: string },
): Promise<void> {
  const queueId = idOf(id);
  const tokenHash = deps.signatureChecks.hashOf(bytesOf(body.token));
  await writeProtected(deps, async (tx) => {
    const { accountId, id: deviceId } = await requireDevice(tx, viewer);
    const { message } = body;
    await removeText(tx, { accountId, deviceId, queueId, message, tokenHash });
  });
}

export async function readWaiting(
  deps: Deps,
  viewer: Viewer,
  { queues }: ProtectedFetchBody,
): Promise<ProtectedEnvelopes> {
  await countRead(
    deps,
    viewer,
    queues.map(({ chat }) => chat),
  );
  const deviceId = await deviceIdOf(deps.db, viewer);
  const waiting = await readEnvelopes(deps.db, { accountId: viewer.userId, deviceId, queues });
  const chats = waiting.queues.map((queue) => ({
    ...queue,
    envelopes: queue.envelopes.map((one) => ({
      ...one,
      bytes: one.bytes === null ? null : textOf(one.bytes),
      createdAt: one.createdAt.toISOString(),
    })),
  }));
  const { element } = wire.ProtectedEnvelopesSchema.shape.queues;
  const queuesSaid = await sayable(deps, 'chat', element, chats, ({ chat }) => chat);
  return { queues: queuesSaid, more: waiting.more };
}

/**
 * Whether a text waits for the device of this session: in a chat that is neither muted nor with somebody
 * blocked, and after what this person deleted. Unlike a push, the first text of somebody unknown counts.
 */
export async function hasWaiting(deps: Deps, viewer: Viewer): Promise<boolean> {
  if (!(await flagsOf(deps).isOn('protected_chats'))) {
    return false;
  }
  const a = sql`${viewer.userId}::uuid`;
  const other = sql`case when c.user_a = ${a} then c.user_b else c.user_a end`;
  // index: chat_devices_session, chat_cursors_device, chat_queues_pkey, conversations_pkey,
  // conversation_members_pkey, chat_people_pkey, room_members_pkey, chat_envelopes_pkey
  const [row] = await deps.db.execute<{ waits: boolean }>(
    sql`select exists (
          select 1 from chat_devices d
          join chat_cursors k on k.device_id = d.id and k.status = 'active'
          join chat_queues q on q.id = k.queue_id and q.last_text > k.fetched_place
          left join chat_people p on p.queue_id = q.id and p.account_id = ${a}
          where d.session_id = ${viewer.sessionId}::uuid and d.account_id = ${a}
            and d.status = 'active' and q.last_text > coalesce(p.cleared_place, 0)
            and (exists (select 1 from conversations c
                         join conversation_members m on m.conversation_id = c.id and m.user_id = ${a}
                         where c.id = q.conversation_id and not m.muted
                           and (c.status = 'active' or (c.status = 'request' and c.requested_by <> ${a}))
                           and ${visibleTo(viewer.userId, other)})
                 or exists (select 1 from room_members m
                            where m.room_id = q.room_id and m.user_id = ${a}
                              and m.status = 'active' and not m.muted))
            and exists (select 1 from chat_envelopes e
                        where e.queue_id = q.id and e.kind = 'text' and e.bytes is not null
                          and e.place > greatest(k.fetched_place, p.cleared_place)
                          and not e.place <@ k.skipped)) as waits`,
    'objects',
  );
  return row?.waits === true;
}

export async function markFetched(
  deps: Deps,
  viewer: Viewer,
  { queues }: ProtectedFetchedBody,
): Promise<void> {
  await writeProtected(deps, async (tx) => {
    const { id: deviceId } = await requireDevice(tx, viewer);
    await noteFetched(tx, { deviceId, queues });
  });
}

/** Notes up to which message somebody has read a chat of two. */
export async function markRead(
  deps: Deps,
  viewer: Viewer,
  id: string,
  message: string,
): Promise<void> {
  await writeProtected(deps, async (tx, now) => {
    await requireDevice(tx, viewer);
    const input = { queueId: idOf(id), accountId: viewer.userId, message, now };
    const noted = await protectedOf(deps).noteRead(tx, input);
    if (!noted.ok) {
      throw refusedInChat(noted, now);
    }
  });
}

/** Deletes a chat of two for this person, up to the place that was on the screen. */
export async function clearChat(
  deps: Deps,
  viewer: Viewer,
  id: string,
  place: number,
): Promise<void> {
  await writeProtected(deps, async (tx, now) => {
    await requireDevice(tx, viewer);
    const input = { queueId: idOf(id), accountId: viewer.userId, place, now };
    const cleared = await protectedOf(deps).clearChat(tx, input);
    if (!cleared.ok) {
      throw refusedInChat(cleared, now);
    }
    await noteClearedTime(tx, input.queueId, input.accountId);
  });
}

/** Who is in a chat, for somebody in it; null when nothing moved since `known`. */
export async function readChatPeople(
  deps: Deps,
  viewer: Viewer,
  id: string,
  { known, only }: { known?: number | undefined; only?: 'moved' | undefined },
): Promise<ProtectedPeople> {
  const queueId = idOf(id);
  await countRead(deps, viewer, [queueId]);
  const deviceId = await deviceIdOf(deps.db, viewer);
  const input = { accountId: viewer.userId, deviceId, queueId, sees: visibleTo };
  if ((await readQueueOfDevice(deps.db, input)) === null) {
    throw new ApiError('not_found');
  }
  const asked = { viewer: viewer.userId, now: deps.clock.now(), onlyMoved: only === 'moved' };
  const answer = await readPeople(deps.db, queueId, known ?? null, asked);
  if (answer === null) {
    return null;
  }
  const { element } = PeopleSchema.shape.people;
  const people: typeof answer.people = [];
  for (const person of answer.people) {
    const devicesOf = (ids: readonly string[]): Promise<string[]> =>
      sayable(deps, 'device', element.shape.devices.element, ids, () => queueId);
    people.push({
      ...person,
      devices: await devicesOf(person.devices),
      absent: await devicesOf(person.absent),
    });
  }
  return { ...answer, people: await sayable(deps, 'person', element, people, () => queueId) };
}

export async function readOwnInvitation(
  deps: Deps,
  viewer: Viewer,
  id: string,
  place: number,
): Promise<ProtectedInvitation> {
  const queueId = idOf(id);
  await countRead(deps, viewer, [queueId]);
  const deviceId = await deviceIdOf(deps.db, viewer);
  const input = { accountId: viewer.userId, deviceId, queueId, place };
  const found = await readInvitation(deps.db, input);
  if (found === null) {
    throw new ApiError('not_found');
  }
  return {
    place: found.place,
    welcome: textOf(found.welcome),
    secrets: textOf(found.secrets),
    roster: textOf(found.roster),
    tree: await Promise.all(
      found.tree.map(async ({ hash, body, objectKey }) => ({
        hash,
        bytes: body === null ? null : textOf(body),
        url: objectKey === null ? null : await linkOfPiece(deps, objectKey),
      })),
    ),
  };
}

export async function takeInvitation(
  deps: Deps,
  viewer: Viewer,
  id: string,
  place: number,
): Promise<void> {
  const queueId = idOf(id);
  await writeProtected(deps, async (tx) => {
    const { id: deviceId } = await requireDevice(tx, viewer);
    await noteInvitationTaken(tx, { deviceId, queueId, place });
  });
}

/** A device that cannot follow any more asks the others to take it in again. */
export async function askAgain(
  deps: Deps,
  viewer: Viewer,
  id: string,
  body: { package: string },
): Promise<void> {
  const queueId = idOf(id);
  await writeProtected(
    deps,
    async (tx, now) => {
      const device = await requireDevice(tx, viewer);
      const input = { queueId, device, package: bytesOf(body.package), now };
      const wasAsking = await isAskingAlready(tx, queueId, device.id);
      const asked = await protectedOf(deps, viewer.userId).askAgain(tx, input);
      if (!asked.ok) {
        const people = [viewer.userId];
        // Of a chat of others nothing is told, and one that is not there answers the same.
        if ((await peopleAmong(tx, { queueId, people })).length === 0) {
          throw new ApiError('not_found');
        }
        throw refusedInChat(asked, now);
      }
      // Asking again before anybody took it in gives the others nothing new to do.
      if (!wasAsking) {
        const of = { chat: queueId, userId: viewer.userId, what: 'rejoin' } as const;
        await countInChat(tx, deps.keyRing, of, now);
      }
    },
    { viewer, body },
  );
}

async function isAskingAlready(tx: Tx, queueId: string, deviceId: string): Promise<boolean> {
  // index: chat_cursors_pkey
  const [row] = await tx.execute<{ asks: boolean }>(
    sql`select rejoin_package is not null as asks from chat_cursors
        where queue_id = ${queueId}::uuid and device_id = ${deviceId}::uuid`,
    'objects',
  );
  return row?.asks === true;
}

/** Whether a message is stored, for somebody in its chat, however old its id is. */
export async function readMessageState(
  deps: Deps,
  viewer: Viewer,
  id: string,
): Promise<ProtectedMessageState> {
  const place = await readMessagePlace(deps.db, { accountId: viewer.userId, message: idOf(id) });
  return { stored: place !== null, place };
}
