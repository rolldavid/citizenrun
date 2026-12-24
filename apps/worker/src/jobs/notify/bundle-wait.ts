import type { Db, Tx } from '@citizenrun/db';
import type { JobPayload } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { JobContext } from '../../context.ts';

// The one rule for a notice a bundle raised (J-notify.event step 1, D-1115): it goes out once its
// bundle is `loaded`, waits while the bundle is `loading`, and is dropped at any other status.

type NotifyEventPayload = JobPayload<'notify.event'>;

/** The events a bundle raises; `bundleId` is null when something else raised one. */
export type BundleEvent = Extract<NotifyEventPayload, { bundleId: string | null }>;

/** Seconds until a notice whose bundle is still loading is looked at again. */
const LOADING_RETRY_SECONDS = 900; // D-1115
/** A notice that has waited this long since its first wait is dropped. */
const LOADING_LIMIT_MS = 24 * 60 * 60 * 1000; // D-1115

/** What the bundle's status asks of its notices; a notice no bundle raised goes out. */
export async function bundleVerdict(
  db: Db | Tx,
  bundleId: string | null,
): Promise<'go' | 'wait' | 'drop'> {
  if (bundleId === null) {
    return 'go';
  }
  // index: data_bundles_pkey
  const [row] = await db.execute<{ status: string }>(
    sql`select status from data_bundles where id = ${bundleId}::uuid`,
    'objects',
  );
  if (row?.status === 'loaded') {
    return 'go';
  }
  return row?.status === 'loading' ? 'wait' : 'drop';
}

// What the notice is about, next to its bundle: the two name one notice.
function subjectOf(payload: BundleEvent): string {
  switch (payload.event) {
    case 'deadline_changed':
      return payload.declarationId;
    case 'new_candidacy':
    case 'new_registration':
      return payload.candidacyId;
    case 'new_votes':
      return payload.bodyKey;
    case 'new_money':
      return payload.scope;
  }
}

// Sends the same event again to start later, carrying the time of its first wait. The throttle
// makes a retried job send it once; the next look falls in a later window.
async function waitForLoad(ctx: JobContext, payload: BundleEvent, now: Date): Promise<void> {
  const { event, bundleId } = payload;
  // A job queued before the field existed starts its count here.
  const waitingSinceMs = payload.waitingSinceMs ?? now.getTime();
  if (now.getTime() - waitingSinceMs >= LOADING_LIMIT_MS) {
    ctx.log.warn('notify.event.dropped', { notifyEvent: event, reason: 'bundle_still_loading' });
    return;
  }
  // A throttled send returns null: the notice is queued already.
  await ctx.enqueue(
    'notify.event',
    { ...payload, waitingSinceMs },
    {
      startAfter: LOADING_RETRY_SECONDS,
      throttle: {
        seconds: LOADING_RETRY_SECONDS,
        key: `${event}:${subjectOf(payload)}:${bundleId ?? ''}`,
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
    await waitForLoad(ctx, payload, now);
  } else if (verdict === 'drop') {
    ctx.log.info('notify.event.dropped', {
      notifyEvent: payload.event,
      reason: 'bundle_not_loaded',
    });
  }
  return verdict === 'go';
}
