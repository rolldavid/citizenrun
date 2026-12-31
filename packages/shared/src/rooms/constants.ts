// The numbers of the rooms: discussions of offices and people, and private groups.

/** The most people active in one discussion; a room keeps its own number, which an admin can set. */
export const DISCUSSION_MEMBER_LIMIT = 100_000;
/** The most people of one group: those in it and the invitations that look open, together. */
export const GROUP_MEMBER_LIMIT = 1_000;
/** The most discussions one person is active in. A follow is saved beyond it, without a chat. */
export const DISCUSSIONS_PER_PERSON = 2_000;
/** The most groups one person is active in. */
export const GROUPS_PER_PERSON = 200;
/** Entries by Discuss in 24 hours; those that come from a follow count as follows alone. */
export const DISCUSS_JOINS_PER_DAY = { newAccount: 50, established: 200 } as const;

/** How long a follow waits for the room's seat before the join is left to the sweep. */
export const FOLLOW_JOIN_LOCK_MS = 300;
/** How long everybody else waits for it: less than a statement may take, so the wait ends first. */
export const DISCUSS_LOCK_MS = 1_500;

/** A waiting join is given up after this many days. */
export const JOIN_INTENT_KEEP_DAYS = 7;
/** People joined to one room in one transaction of the sweep. */
export const JOIN_SWEEP_BATCH = 500;
/** The wait before a failed join is tried again doubles from one minute to this many. */
export const JOIN_RETRY_MAX_MINUTES = 60;

/** The most subjects one read of chat states takes. */
export const DISCUSSION_STATES_MAX = 100;

/** An invitation is open this many days, and its row goes as many days after its end. */
export const INVITATION_OPEN_DAYS = 30;
/** Lifted sanctions, and memberships of a group that ended, stay this many days. */
export const ROOM_HISTORY_KEEP_DAYS = 365;
/** An invitation stays this many days after its end, and so does a closed group nobody is in. */
export const ROOM_ENDED_KEEP_DAYS = 30;

/** Of one API process's database connections, the most that rooms use at one time. */
export const ROOM_DB_SLOTS = 5;
/** Of these the ones that nobody but somebody who writes may take. */
export const ROOM_DB_SLOTS_FOR_SENDS = 1;
/**
 * The longest somebody who joins waits in one request: well under the 25 seconds after which a server
 * that is stopping cuts its requests, and the 60 of the proxy.
 */
export const ROOM_JOIN_WAIT_MS = 15_000;
/** Presses of Discuss whose sender is looked up at one time, and the longest one waits for that. */
export const ROOM_JOINS_CHECKED_AT_ONCE = 4;
export const ROOM_JOIN_CHECK_WAIT_MS = 8_000;
/**
 * How many of them each kind of work may hold, how many requests may wait for one, in all and for one
 * room, and for how long. Joins go one room at a time.
 */
export const ROOM_DB_LANES = {
  send: { slots: 3, waiting: 200, waitingPerKey: 100, waitMs: 5_000 },
  read: { slots: 2, waiting: 200, waitingPerKey: 50, waitMs: 2_000 },
  join: { slots: 1, waiting: 200, waitingPerKey: 2, waitMs: ROOM_JOIN_WAIT_MS },
  other: { slots: 2, waiting: 200, waitingPerKey: 50, waitMs: 1_000 },
} as const;
/** Readers of one room that one read answers, and those that may wait for the next ones. */
export const ROOM_READERS_AT_ONCE = 500;
export const ROOM_READERS_WAITING_MAX = 5_000;
/** People whom one transaction brings into a room, and those that may wait for it in one server. */
export const ROOM_JOINS_AT_ONCE = 200;
export const ROOM_JOINS_WAITING_MAX = 10_000;
