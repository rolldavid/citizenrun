import { visibleTo } from '@citizenrun/db';
import type { Tx } from '@citizenrun/db';
import {
  noteDeviceSeen,
  noteFetched,
  noteInvitationTaken,
  readEnvelopes,
  readInvitation,
  readMessagePlace,
  readPeople,
  readQueueOfDevice,
  readQueues,
  removeText,
} from '@citizenrun/messaging/server/protected';
import type { ActiveDevice, ChatOf, QueueOfDevice } from '@citizenrun/messaging/server/protected';
import { ApiError } from '@citizenrun/shared';
import { z } from 'zod';
import type { Deps } from '../../deps.ts';
import { decodeCursor, encodeCursor } from '../../lib/cursor.ts';
import type { Viewer } from '../../middleware/session.ts';
import { countInTurn } from '../limits/daily-limits.ts';
import { canStartConversation } from '../messages/lookup.ts';
import { decideNewPair } from '../messages/start.ts';
import { bytesOf, changeIn, idOf, startIn, textIn, textOf } from './bytes.ts';
import { deviceIdOf, requireDevice } from './devices.ts';
import { protectedOf } from './host.ts';
import { refused, writeProtected } from './refusals.ts';
import { refuseTurnedAway } from './reports.ts';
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

export async function listQueues(
  deps: Deps,
  viewer: Viewer,
  cursor: string | undefined,
): Promise<ProtectedQueuePage> {
  const accountId = viewer.userId;
  const deviceId = await deviceIdOf(deps.db, viewer);
  await deps.db.transaction((tx) => noteDeviceSeen(tx, deviceId, deps.clock.now()));
  const after = cursor === undefined ? null : decodeCursor(PageCursorSchema, cursor).after;
  const { queues, next } = await readQueues(deps.db, {
    accountId,
    deviceId,
    after,
    sees: visibleTo,
  });
  return {
    queues: queues.map(queueAnswer),
    nextCursor: next === null ? null : encodeCursor(PageCursorSchema, { after: next }),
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
  tx: Tx,
  viewer: Viewer,
  body: Pick<ProtectedChatBody, 'kind' | 'person'>,
  now: Date,
): Promise<ChatOf> {
  if (body.kind === 'own') {
    return { kind: 'own' };
  }
  const { person } = body;
  if (body.kind === 'group' || person === null) {
    throw new ApiError('protected_paused');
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

/** A new chat with its first group and text. When one is there already, the answer is that one. */
export async function startChat(
  deps: Deps,
  viewer: Viewer,
  body: ProtectedChatBody,
): Promise<ProtectedQueue> {
  return writeProtected(deps, async (tx, now) => {
    const device = await requireDevice(tx, viewer);
    const of = await chatOf(tx, viewer, body, now);
    const start = await startIn(tx, deps, body.start, now);
    const { chat } = body;
    const started = await protectedOf(deps).startChat(tx, { chat, of, device, start, now });
    if (!started.ok && started.code !== 'exists') {
      throw refused(started.code, now);
    }
    return queueFor(tx, device, started.queue.id);
  });
}

export async function startPeriod(
  deps: Deps,
  viewer: Viewer,
  id: string,
  body: ProtectedStartBody,
): Promise<ProtectedQueue> {
  const queueId = idOf(id);
  return writeProtected(deps, async (tx, now) => {
    const device = await requireDevice(tx, viewer);
    const start = await startIn(tx, deps, body, now);
    const started = await protectedOf(deps).startPeriod(tx, { queueId, device, start, now });
    if (!started.ok) {
      throw refused(started.code, now);
    }
    return queueFor(tx, device, queueId);
  });
}

export async function sendText(
  deps: Deps,
  viewer: Viewer,
  id: string,
  body: ProtectedTextBody,
): Promise<{ place: number; createdAt: string }> {
  const queueId = idOf(id);
  return writeProtected(deps, async (tx, now) => {
    const device = await requireDevice(tx, viewer);
    const text = textIn(body);
    const stored = await protectedOf(deps).storeText(tx, { queueId, device, text, now });
    if (!stored.ok) {
      throw refused(stored.code, now);
    }
    return { place: stored.place, createdAt: stored.createdAt.toISOString() };
  });
}

export async function sendChange(
  deps: Deps,
  viewer: Viewer,
  id: string,
  body: ProtectedChangeBody,
): Promise<{ place: number }> {
  const queueId = idOf(id);
  return writeProtected(deps, async (tx, now) => {
    const device = await requireDevice(tx, viewer);
    const change = await changeIn(tx, deps, body, now);
    const stored = await protectedOf(deps).storeChange(tx, { queueId, device, change, now });
    if (!stored.ok) {
      throw refused(stored.code, now);
    }
    return { place: stored.place };
  });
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
  const deviceId = await deviceIdOf(deps.db, viewer);
  const waiting = await readEnvelopes(deps.db, { accountId: viewer.userId, deviceId, queues });
  return {
    queues: waiting.queues.map((queue) => ({
      ...queue,
      envelopes: queue.envelopes.map((one) => ({
        ...one,
        bytes: one.bytes === null ? null : textOf(one.bytes),
        createdAt: one.createdAt.toISOString(),
      })),
    })),
    more: waiting.more,
  };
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
      throw refused(noted.code, now);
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
    const input = { queueId: idOf(id), accountId: viewer.userId, place };
    const cleared = await protectedOf(deps).clearChat(tx, input);
    if (!cleared.ok) {
      throw refused(cleared.code, now);
    }
  });
}

/** Who is in a chat, for somebody in it; null when nothing moved since `known`. */
export async function readChatPeople(
  deps: Deps,
  viewer: Viewer,
  id: string,
  known: number | undefined,
): Promise<ProtectedPeople> {
  const queueId = idOf(id);
  const deviceId = await deviceIdOf(deps.db, viewer);
  const input = { accountId: viewer.userId, deviceId, queueId, sees: visibleTo };
  if ((await readQueueOfDevice(deps.db, input)) === null) {
    throw new ApiError('not_found');
  }
  return readPeople(deps.db, queueId, known ?? null);
}

export async function readOwnInvitation(
  deps: Deps,
  viewer: Viewer,
  id: string,
  place: number,
): Promise<ProtectedInvitation> {
  const queueId = idOf(id);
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
    tree: found.tree.map(({ hash, body }) => ({
      hash,
      bytes: body === null ? null : textOf(body),
      url: null,
    })),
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
  await writeProtected(deps, async (tx, now) => {
    const device = await requireDevice(tx, viewer);
    const input = { queueId, device, package: bytesOf(body.package) };
    const asked = await protectedOf(deps).askAgain(tx, input);
    if (!asked.ok) {
      throw refused(asked.code, now);
    }
  });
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
