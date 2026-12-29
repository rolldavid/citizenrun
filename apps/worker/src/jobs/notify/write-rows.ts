import {
  FEED_NOTICES_LISTED,
  FEED_NOTIFICATION_TYPES,
  emitEvent,
  insertNotificationRows,
} from '@citizenrun/db';
import type { NotificationRowInput, Tx } from '@citizenrun/db';
import { newId, noticeWanted, resolveNotificationSetting } from '@citizenrun/shared';
import type { JobPayload } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { JobContext } from '../../context.ts';
import { RetryableJobError } from '../types.ts';
import { NOTIFY_BATCH_SIZE, enqueuePushFor } from './batching.ts';
import type { Recipient } from './social-recipients.ts';

// Steps 4 and 5 of J-notify.event, which every notice ends with: the rows, and with each new row its
// live event, its push and its e-mail, in one transaction.

type NotifyEventName = JobPayload<'notify.event'>['event'];

/** Why an event writes no notification; logged as `notify.event.dropped`. */
export type DropReason =
  | 'gone'
  | 'not_public'
  | 'announced'
  | 'actor_inactive'
  | 'office_mismatch'
  | 'ended'
  | 'recipient_inactive'
  | 'undone'
  | 'first_load'
  | 'contest_passed'
  | 'not_mine'
  | 'not_ready'
  | 'not_live'
  | 'no_recipient'
  | 'undecided'
  | 'no_reporter'
  | 'not_suspended'
  | 'not_active'
  | 'not_removed'
  | 'not_failed'
  | 'not_notifiable'
  | 'not_listed'
  | 'already_read'
  | 'reported'
  | 'switch_off'
  | 'withdrawn'
  | 'unclaimed';

export type Counts = { recipients: number; inserted: number };

// The event's name goes in `notifyEvent`: `event` is the log line's own key.
export function drop(ctx: JobContext, event: NotifyEventName, reason: DropReason): void {
  ctx.log.info('notify.event.dropped', { notifyEvent: event, reason });
}

export function finish(ctx: JobContext, event: NotifyEventName, counts: Counts): void {
  ctx.log.info('notify.event.done', {
    notifyEvent: event,
    recipients: counts.recipients,
    inserted: counts.inserted,
  });
}

// Step 5's live event: one `notification` per distinct recipient of the rows a batch inserted, in
// that batch's transaction (E-13). A batch that inserted nothing sends nothing.
export async function sendNotificationEvents(
  tx: Tx,
  created: ReadonlyArray<{ userId: string }>,
): Promise<void> {
  for (const userId of new Set(created.map((row) => row.userId))) {
    await emitEvent(tx, { u: userId, t: 'notification' });
  }
}

/** The rows that are never pushed: an admin alert (D-801), and what a chat tells by its own pushes or by none. */
const NEVER_PUSHED: ReadonlySet<string> = new Set(['admin_alert', 'new_chat', 'discussion_added']);

/** One row to write for one recipient. */
export type Planned = { recipient: Recipient; row: NotificationRowInput };

/** The email a written row sends, decided from its recipient's settings; null for none. */
export type EmailFor = (
  notificationId: string,
  recipient: Recipient,
) => JobPayload<'notify.email'> | null;

export const NO_EMAIL: EmailFor = () => null;

/** False for a notice of the feed once the feed has left Activity. */
function stillTold(type: string): boolean {
  return FEED_NOTICES_LISTED || !(FEED_NOTIFICATION_TYPES as readonly string[]).includes(type);
}

/**
 * Writes the planned rows in the caller's transaction, and for each inserted row its live event, its
 * push (never for one of NEVER_PUSHED) and its email. News of offices is written only for a
 * recipient whose switch is on (D-1144). Returns the rows inserted.
 */
export async function writeBatch(
  ctx: JobContext,
  tx: Tx,
  plans: readonly Planned[],
  { emailFor = NO_EMAIL, pushPriority }: { emailFor?: EmailFor; pushPriority?: number } = {},
): Promise<number> {
  const byId = new Map(
    plans
      .filter(
        ({ recipient, row }) =>
          stillTold(row.type) && noticeWanted(recipient.notificationSettings, row.type),
      )
      .map((plan) => [newId(), plan]),
  );
  if (byId.size === 0) {
    return 0;
  }
  const rows = [...byId].map(([id, plan]) => ({
    ...plan.row,
    id,
    userId: plan.recipient.userId,
  }));
  const created: Awaited<ReturnType<typeof insertNotificationRows>> = [];
  for (let start = 0; start < rows.length; start += NOTIFY_BATCH_SIZE) {
    created.push(
      ...(await insertNotificationRows(tx, rows.slice(start, start + NOTIFY_BATCH_SIZE))),
    );
  }
  await sendNotificationEvents(tx, created);
  for (const notification of created) {
    const plan = byId.get(notification.id);
    if (plan === undefined) {
      continue;
    }
    const { type } = plan.row;
    if (
      !NEVER_PUSHED.has(type) &&
      resolveNotificationSetting(plan.recipient.notificationSettings, type, 'push')
    ) {
      await enqueuePushFor(
        ctx.enqueue,
        tx,
        { id: notification.id, userId: notification.userId, type },
        pushPriority,
      );
    }
    const email = emailFor(notification.id, plan.recipient);
    if (email !== null) {
      await ctx.enqueue('notify.email', email, { tx });
    }
  }
  return created.length;
}

/** Writes the planned rows, a batch per transaction. Returns the rows inserted. */
export async function writePlanned(
  ctx: JobContext,
  plans: readonly Planned[],
  emailFor: EmailFor,
): Promise<number> {
  let inserted = 0;
  for (let start = 0; start < plans.length; start += NOTIFY_BATCH_SIZE) {
    const batch = plans.slice(start, start + NOTIFY_BATCH_SIZE);
    inserted += await ctx.db.transaction((tx) => writeBatch(ctx, tx, batch, { emailFor }));
  }
  return inserted;
}

/** The settings of each recipient, read when its rows are written. */
export async function recipientsOf(
  ctx: JobContext,
  userIds: readonly string[],
): Promise<Recipient[]> {
  if (userIds.length === 0) {
    return [];
  }
  // index: users_pkey
  const rows = await ctx.db.execute<{ id: string; notification_settings: unknown }>(
    sql`select id, notification_settings from users
        where id = any(${sql.param([...userIds])}::uuid[]) and status = 'active'
        order by id`,
    'objects',
  );
  return rows.map((row) => ({ userId: row.id, notificationSettings: row.notification_settings }));
}

/** Between batches: the heartbeat, and a retry when the worker is shutting down. */
export async function heartbeat(ctx: JobContext): Promise<void> {
  await ctx.touch();
  if (ctx.signal.aborted) {
    throw new RetryableJobError('shutdown');
  }
}
