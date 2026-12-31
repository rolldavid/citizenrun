import { previewDiscussion, readDiscussionRecords, subjectKey } from '@citizenrun/db';
import type { DiscussionSubjectRef, EnterResult, Tx } from '@citizenrun/db';
import {
  ApiError,
  DISCUSS_LOCK_MS,
  ROOM_JOINS_AT_ONCE,
  ROOM_JOINS_WAITING_MAX,
  ROOM_JOIN_WAIT_MS,
} from '@citizenrun/shared';
import type { DiscussionDoor } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { checkDiscussJoins, countInTurnTogether } from '../limits/daily-limits.ts';
import type { RoomViewer } from './doors.ts';
import { busyAnswer, enterTogether, isRoomBusy, refuseWhenBusy } from './enter.ts';
import { roomGateOf } from './gate.ts';
import { roomSubject } from './subjects.ts';
import { createTogether } from './together.ts';
import type { Together } from './together.ts';

// Discuss. When a discussion is on everybody's lips thousands press at the same moment. They wait here
// without a connection, and one transaction brings many of them in: each is decided by themselves, in
// the order in which they came, under the one lock of the room. A press that finds no place in time is
// told to come back and leaves nothing behind that would open a chat later.

/** Smaller parts of joins that failed together are tried for this long. */
const PARTS_MS = 5_000;

/** What became of each who asked, in their order. */
async function joinMany(
  deps: Deps,
  subject: DiscussionSubjectRef,
  viewers: readonly RoomViewer[],
): Promise<(DiscussionDoor | Error)[]> {
  const now = deps.clock.now();
  const [anyone] = viewers;
  const record = (await readDiscussionRecords(deps.db, [subject], now)).get(subjectKey(subject));
  // The public record is the same for everybody who asks.
  const about =
    record === undefined || anyone === undefined
      ? null
      : await roomSubject(deps, record, anyone.userId, now);
  if (about === null) {
    return viewers.map(() => new ApiError('not_found'));
  }
  // The same press, sent twice, is one.
  const people = new Map(viewers.map((viewer) => [viewer.userId, viewer]));
  const refused = new Map<string, ApiError>();

  // Those who may try: a new entry counts for the day, one after another for each person.
  const who = async (tx: Tx, joinsOpen: boolean): Promise<readonly string[]> => {
    refused.clear();
    const all = [...people.keys()];
    if (!joinsOpen) {
      return all;
    }
    const held = await countInTurnTogether(tx, all);
    const here = all.filter((userId) => {
      if (!held.has(userId)) {
        refused.set(userId, busyAnswer());
      }
      return held.has(userId);
    });
    const found = await previewDiscussion(tx, { subject, userIds: here, source: 'discuss', now });
    if (found === null || (found.room !== null && isFull(found.room))) {
      return here;
    }
    const entering = [...people.values()].filter(
      ({ userId }) => found.states.get(userId) === 'enter',
    );
    for (const [userId, allowed] of await checkDiscussJoins(tx, entering, now)) {
      if (!allowed.ok) {
        const { retryAfterSeconds } = allowed;
        refused.set(userId, new ApiError('daily_limit_reached', { retryAfterSeconds }));
      }
    }
    return here.filter((userId) => !refused.has(userId));
  };

  const results = await enterTogether(deps, {
    subject,
    userIds: [...people.keys()],
    source: 'discuss',
    lockMs: DISCUSS_LOCK_MS,
    now,
    who,
  });
  return viewers.map(({ userId }) => {
    const result = results?.get(userId);
    return result === undefined
      ? (refused.get(userId) ?? new ApiError('not_found'))
      : doorOf(about, result);
  });
}

function isFull(room: { activeCount: number; memberLimit: number }): boolean {
  return room.activeCount >= room.memberLimit;
}

function doorOf(
  subject: DiscussionDoor['subject'],
  { state, roomId, epoch }: EnterResult,
): DiscussionDoor | ApiError {
  // The account was suspended or given up while the request was on its way.
  return state === 'inactive'
    ? new ApiError('account_suspended')
    : { subject, state, roomId, epoch };
}

/**
 * `work` for all of them, and when it fails as a whole for each half by itself, and so on: what is
 * wrong with one person reaches nobody else.
 */
export async function inParts<A, R>(
  asks: readonly A[],
  work: (part: readonly A[]) => Promise<readonly (R | Error)[]>,
  until = performance.now() + PARTS_MS,
): Promise<(R | Error)[]> {
  try {
    return [...(await work(asks))];
  } catch (error) {
    if (asks.length <= 1) {
      return asks.map(() =>
        isRoomBusy(error) || !(error instanceof Error) ? busyAnswer() : error,
      );
    }
    if (performance.now() >= until) {
      return asks.map(() => busyAnswer());
    }
    const middle = Math.ceil(asks.length / 2);
    const first = await inParts(asks.slice(0, middle), work, until);
    return [...first, ...(await inParts(asks.slice(middle), work, until))];
  }
}

type Joins = Together<{ viewer: RoomViewer; subject: DiscussionSubjectRef }, DiscussionDoor>;

// One for each app, so two apps in one process never share one.
const joinsByDeps = new WeakMap<Deps, Joins>();

function joinsOf(deps: Deps): Joins {
  let joins = joinsByDeps.get(deps);
  if (joins === undefined) {
    const gate = roomGateOf(deps.db);
    joins = createTogether({
      atOnce: ROOM_JOINS_AT_ONCE,
      waiting: ROOM_JOINS_WAITING_MAX,
      waitingInAll: ROOM_JOINS_WAITING_MAX,
      waitMs: ROOM_JOIN_WAIT_MS,
      turn: (key, run) => gate.run('join', key, run),
      work: (_key, asks) => {
        const [one] = asks;
        return one === undefined
          ? Promise.resolve([])
          : inParts(
              asks.map(({ viewer }) => viewer),
              (part) => joinMany(deps, one.subject, part),
            );
      },
    });
    joinsByDeps.set(deps, joins);
  }
  return joins;
}

/** Discuss: the door after the join. A person who left gets `left` and is asked first. */
export function joinDiscussion(
  deps: Deps,
  input: { viewer: RoomViewer; subject: DiscussionSubjectRef },
): Promise<DiscussionDoor> {
  return refuseWhenBusy(() => joinsOf(deps).ask(subjectKey(input.subject), input));
}
