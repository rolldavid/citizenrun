import type { Db, Tx } from '@citizenrun/db';
import { NOTICE_WAIT_LIMIT_MS } from '@citizenrun/db/bundle';
import type { JobPayload } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { JobContext } from '../../context.ts';
import { fullCoversFilings, newerLoaded } from '../bundle/superseding.ts';

// The one rule for a notice a bundle raised (J-notify.event step 1, D-1115): it goes out once its
// bundle is `loaded`, waits while the bundle is `loading` or `held` (a hold can come after the rows
// are in place, and the approved load raises nothing again), and is dropped at any other status.
// A `rejected` bundle whose rows are in place counts as `held`: the rejection leaves them live. The
// notice of either goes out when a bundle that loaded after those rows were written has taken its
// place, since that one saw no change and raised nothing.

type NotifyEventPayload = JobPayload<'notify.event'>;

/** The events a bundle raises; `bundleId` is null when something else raised one. */
export type BundleEvent = Extract<NotifyEventPayload, { bundleId: string | null }>;

/** The looks at a waiting notice: every 15 minutes in its first hour, then hourly. */
const WAIT_FIRST_SECONDS = 900; // D-1115
const WAIT_LATER_SECONDS = 3600; // D-1115
const FIRST_HOUR_MS = 60 * 60 * 1000;
/** Below every other notice, so that many waiting ones never hold up a fresh one. */
const WAIT_PRIORITY = -1;

type BundleState = {
  id: string;
  status: string;
  kind: string;
  version: string;
  rows_in_place: boolean;
};

/** What the bundle asks of its notices now; a notice no bundle raised goes out. */
export async function bundleVerdict(
  db: Db | Tx,
  bundleId: string | null,
): Promise<'go' | 'wait' | 'drop'> {
  if (bundleId === null) {
    return 'go';
  }
  // `loaded_at` is written with the bundle's rows; a revert clears it, a hold or rejection does not.
  // index: data_bundles_pkey
  const [row] = await db.execute<BundleState>(
    sql`select id, status, kind, version, loaded_at is not null as rows_in_place
        from data_bundles where id = ${bundleId}::uuid`,
    'objects',
  );
  if (row === undefined) {
    return 'drop';
  }
  switch (row.status) {
    case 'loaded':
      return 'go';
    case 'loading':
      return 'wait';
    case 'held':
      return (await replaced(db, row)) ? 'go' : 'wait';
    case 'rejected':
      if (!row.rows_in_place) {
        return 'drop';
      }
      return (await replaced(db, row)) ? 'go' : 'wait';
    default:
      return 'drop';
  }
}

// True when the bundle's rows were written and a bundle that loaded later has taken its place, by
// the rule J-bundle.load supersedes with. A bundle loaded again has newer rows than one that was
// loaded before it, whatever their versions.
async function replaced(db: Db | Tx, row: BundleState): Promise<boolean> {
  return (
    row.rows_in_place &&
    ((await newerLoaded(db, row, row.id)) ?? (await fullCoversFilings(db, row, row.id))) !== null
  );
}

// What the notice is about, next to its bundle: the two name one notice.
export function subjectOf(payload: BundleEvent): string {
  switch (payload.event) {
    case 'deadline_changed':
    case 'government_ends':
      return payload.declarationId;
    case 'new_candidacy':
    case 'new_registration':
    case 'candidacy_changed':
      return payload.candidacyId;
    case 'new_votes':
      return payload.bodyKey;
    case 'new_money':
      return payload.scope;
    case 'office_news':
      return 'offices'; // One event per bundle.
  }
}

// Sends the same event again to start later, carrying the time of its first wait. The throttle
// makes a retried job send it once; the next look falls in a later window. The windows of the two
// intervals have keys of their own: an hour's window starts where one of its quarters does.
async function waitForBundle(ctx: JobContext, payload: BundleEvent, now: Date): Promise<void> {
  const { event, bundleId } = payload;
  // A job queued before the field existed starts its count here.
  const waitingSinceMs = payload.waitingSinceMs ?? now.getTime();
  const waitedMs = now.getTime() - waitingSinceMs;
  if (waitedMs >= NOTICE_WAIT_LIMIT_MS) {
    ctx.log.warn('notify.event.dropped', { notifyEvent: event, reason: 'bundle_not_settled' });
    return;
  }
  const seconds = waitedMs < FIRST_HOUR_MS ? WAIT_FIRST_SECONDS : WAIT_LATER_SECONDS;
  // The last look is at the limit, never past it.
  const startAfter = Math.min(seconds, Math.ceil((NOTICE_WAIT_LIMIT_MS - waitedMs) / 1000));
  // A throttled send returns null: the notice is queued already.
  await ctx.enqueue(
    'notify.event',
    { ...payload, waitingSinceMs },
    {
      startAfter,
      priority: WAIT_PRIORITY,
      throttle: {
        seconds,
        key: `${event}:${subjectOf(payload)}:${bundleId ?? ''}:${String(seconds)}`,
      },
    },
  );
  ctx.log.info('notify.event.waiting', { notifyEvent: event });
}

/** True when the notice may go out now; else it was sent again for later or dropped, and logged. */
export async function bundleAllows(
  ctx: JobContext,
  payload: BundleEvent,
  now: Date,
): Promise<boolean> {
  const verdict = await bundleVerdict(ctx.db, payload.bundleId);
  if (verdict === 'wait') {
    await waitForBundle(ctx, payload, now);
  } else if (verdict === 'drop') {
    ctx.log.info('notify.event.dropped', {
      notifyEvent: payload.event,
      reason: 'bundle_not_loaded',
    });
  }
  return verdict === 'go';
}
