import { randomUUID } from 'node:crypto';
import { emitEvent, settleNewChat, visibleTo } from '@citizenrun/db';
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
import { enqueueOf, flagsOf } from '../../deps.ts';
import type { Deps } from '../../deps.ts';
import { deleteSession } from '../auth/sessions.ts';
import { sayableChecks } from './sayable.ts';
import type { CheckedList } from './sayable.ts';

// What the store of protected chats asks of this application. Nothing here logs.

/** Seconds in which a person is woken once, whatever comes in all their chats. */
const WAKE_ONCE_SECONDS = 10;

type Part = Parameters<ProtectedHost['isOpen']>[0];

const isOn = (key: 'protected_chats' | 'protected_files' | 'dms_open'): SQL =>
  // index: app_flags_pkey
  sql`exists (select 1 from app_flags where key = ${key} and enabled)`;

/**
 * One switch opens it all; the switch of private messages stops starting and sending too, but not the
 * change that takes a lost device out.
 */
function isOpen(part: Part): SQL {
  switch (part) {
    case 'protected_only':
    case 'protected_devices_open':
    case 'protected_changes_open':
      return isOn('protected_chats');
    case 'protected_start_open':
    case 'protected_send_open':
      return sql`(${isOn('protected_chats')} and ${isOn('dms_open')})`;
    case 'protected_files_open':
      return sql`(${isOn('protected_chats')} and ${isOn('protected_files')} and ${isOn('dms_open')})`;
    case 'protected_groups_open':
    case 'protected_recovery_open':
    case 'protected_reports_open':
      return sql`false`;
    default:
      return assertNever(part);
  }
}

/** Tells a person that something waits. The job names them alone, so no table says who wrote to whom. */
async function wakePerson(deps: Deps, tx: Tx, userId: string): Promise<void> {
  await enqueueOf(deps)(
    'notify.push',
    { kind: 'waiting', userId, sessionIds: null },
    { tx, debounce: { seconds: WAKE_ONCE_SECONDS, key: `waiting:${userId}` } },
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
      for (const userId of await peopleToWake(tx, { queueId, from })) {
        await wakePerson(deps, tx, userId);
      }
    },
    endSessions: async (tx, sessionIds) => {
      for (const id of sessionIds) {
        // A fresh start says nothing of a lost device: the others keep what they have, closed (D-1265).
        await deleteSession(tx, id, { isClosed: !isFreshStart });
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
        return wakePerson(deps, tx, notice.userId);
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

/** 503 protected_paused until private messages are encrypted ones. */
export async function requireProtected(deps: Deps): Promise<void> {
  if (!(await flagsOf(deps).isOn('protected_chats'))) {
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
