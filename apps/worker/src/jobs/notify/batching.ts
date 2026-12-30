import type { Enqueue, Tx } from '@citizenrun/db';
import { GroupedPushTypeSchema } from '@citizenrun/shared';
import type { GroupedPushType } from '@citizenrun/shared';

/** Recipients one J-notify.event batch writes in one transaction. */
export const NOTIFY_BATCH_SIZE = 1000;
/** The pages of followers one job tells of a load's news before another goes on. */
export const LOAD_NEWS_PAGES = 50;
/** A page is sent once: a retried job that had written its rows does not start a second walk. */
export const PAGE_ONCE_SECONDS = 3600;
/** One push per user and batched type per slot of this many seconds (D-238). */
export const PUSH_DEBOUNCE_SECONDS = 900;
/** The news of a candidacy is pushed in a 60-second burst window instead (PC04-27, D-945). */
export const NEW_FILING_DEBOUNCE_SECONDS = 60;

/**
 * The debounce window of a batched type: 60 seconds for the news of a candidacy, 900 for every
 * other, the news of a load included (D-238).
 */
export function pushDebounceSeconds(type: GroupedPushType): number {
  return type === 'new_filing' || type === 'new_registration' || type === 'candidacy_changed'
    ? NEW_FILING_DEBOUNCE_SECONDS
    : PUSH_DEBOUNCE_SECONDS;
}
/** Receipts are read 20 minutes after sending (D-247). */
export const PUSH_RECEIPTS_DELAY_SECONDS = 1200;
/** The one retry of missing receipts, 60 minutes after sending (D-247). */
export const PUSH_RECEIPTS_RETRY_DELAY_SECONDS = 2400;
/** Ticket row ids one receipts job carries (D-401). */
export const PUSH_RECEIPTS_MAX_IDS = 1000;
/** A group push carries the unpushed rows of the last 24 hours. */
export const PUSH_GROUP_WINDOW_MS = 24 * 60 * 60 * 1000;
/** One group push summarises at most this many rows. */
export const PUSH_GROUP_MAX_ROWS = 1000;
/** At most one push credentials alert a UTC day (OPS-alert-push-credentials). */
export const PUSH_CREDENTIALS_THROTTLE_SECONDS = 86_400;

const DEADLINE_TYPES: ReadonlySet<string> = new Set(['deadline_reminder', 'deadline_changed']);
/** What a load tells the followers of an office or a person, who may be very many. */
const CIVIC_NEWS_TYPES: ReadonlySet<string> = new Set([
  'new_filing',
  'new_registration',
  'candidacy_changed',
  'new_vote',
  'new_money',
  'result_certified',
  'holder_changed',
]);

/**
 * Which of the pushes that are due goes first, also after the quiet hours: a deadline before everything
 * else, and the news of offices and races behind it all.
 */
export function pushPriorityOf(type: string): number {
  if (DEADLINE_TYPES.has(type)) {
    return 1;
  }
  return CIVIC_NEWS_TYPES.has(type) ? -1 : 0;
}

/** True for the types whose pushes are batched (GroupedPushTypeSchema). */
export function isBatchedType(type: string): type is GroupedPushType {
  return GroupedPushTypeSchema.safeParse(type).success;
}

/** The debounce key of a user's batched pushes of one type: `<user id>:<type>`. */
export function pushDebounceKey(userId: string, type: GroupedPushType): string {
  return `${userId}:${type}`;
}

/**
 * Enqueues the push for one inserted row inside the caller's transaction: a debounced group push
 * for a batched type, a single-row push otherwise.
 */
export async function enqueuePushFor(
  enqueue: Enqueue,
  tx: Tx,
  row: { id: string; userId: string; type: string },
): Promise<void> {
  const { type } = row;
  const priority = pushPriorityOf(type);
  if (isBatchedType(type)) {
    await enqueue(
      'notify.push',
      { kind: 'group', userId: row.userId, type, sessionIds: null },
      {
        tx,
        priority,
        debounce: { seconds: pushDebounceSeconds(type), key: pushDebounceKey(row.userId, type) },
      },
    );
    return;
  }
  await enqueue(
    'notify.push',
    { kind: 'notification', notificationId: row.id, sessionIds: null },
    { tx, priority },
  );
}
