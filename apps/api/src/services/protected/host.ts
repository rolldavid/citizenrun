import { randomUUID } from 'node:crypto';
import {
  emitEvent,
  isPartBegun,
  isPartOpen,
  partOpen,
  settleNewChat,
  visibleTo,
} from '@citizenrun/db';
import type { Tx } from '@citizenrun/db';
import {
  chatPoints,
  deviceLists,
  deviceSignIns,
  keyPackages,
  pairings,
  peopleToWake,
  protectedWrites,
  treePieces,
} from '@citizenrun/messaging/server/protected';
import type { ProtectedHost } from '@citizenrun/messaging/server/protected';
import { ApiError, assertNever, newId } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import { enqueueOf } from '../../deps.ts';
import type { Deps } from '../../deps.ts';
import { deleteSession } from '../auth/sessions.ts';
import { sayableChecks } from './sayable.ts';
import type { CheckedList } from './sayable.ts';

// What the store of protected chats asks of this application. Nothing here logs.

/** Seconds in which a person is woken once, whatever comes in all their chats. */
const WAKE_ONCE_SECONDS = 10;

type Part = Parameters<ProtectedHost['isOpen']>[0];

/** What of private chats is open now. No switch of anything else stops a part of them. */
function isOpen(part: Part): SQL {
  switch (part) {
    case 'protected_only':
      return isPartBegun('protected_chats');
    case 'protected_devices_open':
    case 'protected_changes_open':
    case 'protected_start_open':
    case 'protected_send_open':
      return partOpen('protected_chats');
    case 'protected_files_open':
      return partOpen('protected_files');
    case 'protected_groups_open':
      return partOpen('protected_groups');
    case 'protected_recovery_open':
      return partOpen('protected_recovery');
    case 'protected_reports_open':
      return sql`false`;
    default:
      return assertNever(part);
  }
}

/**
 * Tells people that something waits. Each job names one of them alone, so no table says who wrote to whom
 * or who is in a chat together. A group may be a thousand, and its row is held meanwhile.
 */
async function wakePeople(deps: Deps, tx: Tx, people: readonly string[]): Promise<void> {
  await deps.queue.enqueueEach(
    'notify.push',
    people.map((userId) => ({
      key: `waiting:${userId}`,
      payload: { kind: 'waiting', userId, sessionIds: null },
    })),
    { tx, seconds: WAKE_ONCE_SECONDS },
  );
}

function hostOf(
  deps: Deps,
  by?: string,
  heard?: (list: CheckedList) => void,
  isFreshStart = false,
): ProtectedHost {
  return {
    checks: sayableChecks(deps.signatureChecks, heard),
    newId: () => randomUUID(),
    isOpen,
    emit: (tx, note) => {
      switch (note.t) {
        case 'chat_devices':
          return emitEvent(tx, { u: note.u, t: note.t });
        case 'chat_queue':
          return emitEvent(tx, {
            u: note.u === null ? null : [...note.u],
            t: note.t,
            q: note.q,
            h: note.h,
            ...(by === undefined ? {} : { o: by }),
          });
        case 'chat_out':
          return emitEvent(tx, { u: note.u, t: note.t, q: note.q });
        case 'chat_read':
          return emitEvent(tx, { u: note.u, t: note.t, q: note.q, m: note.m, o: note.o });
        case 'chat_cleared':
          return emitEvent(tx, { u: note.u, t: note.t, q: note.q, h: note.h });
        default:
          return assertNever(note);
      }
    },
    wake: async (tx, { queueId, from }) => {
      await wakePeople(deps, tx, await peopleToWake(tx, { queueId, from }));
    },
    endSessions: async (tx, sessionIds) => {
      for (const id of sessionIds) {
        // A fresh start says nothing of a lost device: the others keep what they have, closed (D-1265).
        const enqueue = enqueueOf(deps);
        await deleteSession(
          tx,
          id,
          isFreshStart ? { isFreshStart, enqueue } : { isClosed: true, tells: true, enqueue },
        );
      }
    },
    store: {
      newId,
      visibleTo,
      // index: follows_pkey
      followsUser: (followerId, userId) =>
        sql`exists (select 1 from follows f where f.follower_id = ${followerId}
                    and f.target_type = 'user' and f.target_id = ${userId})`,
      // An offer of help opens no protected chat, and whether somebody has answered is not known here.
      awaitsReply: () => Promise.resolve(false),
      sendsOpen: isOpen('protected_send_open'),
      emit: async (tx, note) => {
        // Of what is told of readable chats only these can come from a protected one.
        if (note.t === 'request') {
          return emitEvent(tx, { u: note.u, t: note.t, c: note.c });
        }
        if (note.t === 'unread') {
          return emitEvent(tx, { u: note.u, t: note.t });
        }
        throw new Error('A protected chat told what it cannot know.');
      },
      notify: async (notice, { tx }) => {
        if (notice.event !== 'chat_started' || tx === undefined) {
          throw new Error('A protected chat told what it cannot know.');
        }
        return wakePeople(deps, tx, [notice.userId]);
      },
      settleFlags: () => Promise.reject(new Error('No text of a protected chat is ever flagged.')),
      settleNewChat,
    },
  };
}

const made = new WeakMap<Deps, ReturnType<typeof make>>();

function make(
  deps: Deps,
  by?: string,
  heard?: (list: CheckedList) => void,
  isFreshStart?: boolean,
) {
  const host = hostOf(deps, by, heard, isFreshStart);
  return {
    ...chatPoints(host),
    ...deviceLists(host),
    ...deviceSignIns(host),
    ...keyPackages(host),
    ...pairings(host),
    ...protectedWrites(host),
    ...treePieces(host),
  };
}

/**
 * The writes of the store of protected chats, made once for these `deps`. `by`: who writes into a chat,
 * so that nothing is lit on their own devices. `heard` is told of each device list that held.
 * `isFreshStart`: the devices that go with it are only logged out.
 */
export function protectedOf(
  deps: Deps,
  by?: string,
  heard?: (list: CheckedList) => void,
  isFreshStart = false,
): ReturnType<typeof make> {
  if (by !== undefined || heard !== undefined || isFreshStart) {
    return make(deps, by, heard, isFreshStart);
  }
  let store = made.get(deps);
  if (store === undefined) {
    store = make(deps);
    made.set(deps, store);
  }
  return store;
}

/** Whether private groups are open. While they are not, nothing here is larger than two people need. */
export async function groupsOpen(deps: Deps): Promise<boolean> {
  return isPartOpen(deps.db, 'protected_groups');
}

/** 503 protected_paused while the way in for another device, or the sealed copy, is closed. */
export async function requirePart(
  deps: Deps,
  part: 'protected_linking' | 'protected_recovery',
): Promise<void> {
  if (!(await isPartOpen(deps.db, part))) {
    throw new ApiError('protected_paused');
  }
}

/** 503 protected_paused until private messages are encrypted ones. Every route of them begins here. */
export async function requireProtected(deps: Deps): Promise<void> {
  if (!(await isPartOpen(deps.db, 'protected_chats'))) {
    throw new ApiError('protected_paused');
  }
}

/** Tells the devices of both that a request was accepted. False when the chat is none of these. */
export async function tellAccepted(tx: Tx, conversationId: string, by: string): Promise<boolean> {
  // index: chat_queues_conversation
  const [chat] = await tx.execute<{ id: string; head: string; people: string[] }>(
    sql`select q.id, q.head_place as head, array[c.user_a, c.user_b]::text[] as people
        from chat_queues q join conversations c on c.id = q.conversation_id
        where q.conversation_id = ${conversationId}::uuid`,
    'objects',
  );
  if (chat !== undefined) {
    const { id: q, people: u, head } = chat;
    await emitEvent(tx, { u, t: 'chat_queue', q, h: Number(head), o: by });
  }
  return chat !== undefined;
}
