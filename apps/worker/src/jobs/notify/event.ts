import {
  accountNoticeRow,
  adminAlertRow,
  deadlineChangedRow,
  insertNotificationRows,
  publicDeclarationRow,
} from '@citizenrun/db';
import type { NotificationInsert, Tx } from '@citizenrun/db';
import { assertNever, newId, resolveNotificationSetting } from '@citizenrun/shared';
import type { JobPayload } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { JobContext } from '../../context.ts';
import { QUEUE_OPTIONS } from '../../queue-options.ts';
import { RetryableJobError } from '../types.ts';
import type { JobDefinition } from '../types.ts';
import { NOTIFY_BATCH_SIZE, enqueuePushFor } from './batching.ts';

type NotifyEventPayload = JobPayload<'notify.event'>;
type PublicDeclarationEvent = Extract<NotifyEventPayload, { event: 'public_declaration' }>;
type DeadlineChangedEvent = Extract<NotifyEventPayload, { event: 'deadline_changed' }>;
type AccountNoticeEvent = Extract<NotifyEventPayload, { event: 'account_notice' }>;
type AdminAlertEvent = Extract<NotifyEventPayload, { event: 'admin_alert' }>;

/** Why an event writes no notification; logged as `notify.event.dropped`. */
type DropReason =
  | 'gone'
  | 'not_public'
  | 'announced'
  | 'actor_inactive'
  | 'office_mismatch'
  | 'ended'
  | 'bundle_not_loaded'
  | 'recipient_inactive'
  | 'not_mine'
  | 'not_ready';

type Counts = { recipients: number; inserted: number };

// The keyset start: no user id sorts before it.
const FIRST_USER_ID = '00000000-0000-0000-0000-000000000000';

// The event's name goes in `notifyEvent`: `event` is the log line's own key.
function drop(ctx: JobContext, event: NotifyEventPayload['event'], reason: DropReason): void {
  ctx.log.info('notify.event.dropped', { notifyEvent: event, reason });
}

function finish(ctx: JobContext, event: NotifyEventPayload['event'], counts: Counts): void {
  ctx.log.info('notify.event.done', {
    notifyEvent: event,
    recipients: counts.recipients,
    inserted: counts.inserted,
  });
}

// The UTC calendar date of `now`, which dated dedupe keys carry.
function utcDateOf(now: Date): string {
  return now.toISOString().slice(0, 10);
}

type DeclarationSubject = {
  id: string;
  user_id: string;
  office_id: string;
  is_public: boolean;
  ended_at: unknown;
  hidden_at: unknown;
  declarer_status: string;
  announced_before: boolean;
};

type Recipient = { user_id: string; notification_settings: unknown };

// Step 6: the first announcement of this declaration.
async function markAnnounced(tx: Tx, declarationId: string, now: Date): Promise<void> {
  await tx.execute(
    sql`update declarations set announced_at = ${now.toISOString()}::timestamptz
        where id = ${declarationId}::uuid and announced_at is null`,
  );
}

// Followers of the office and users with an open declaration on it, except the declarer, active
// only; one batch keyset by user id. A bookmark is not a follow.
async function recipientBatch(
  ctx: JobContext,
  subject: DeclarationSubject,
  after: string,
): Promise<Recipient[]> {
  // index: follows_target; declarations_office
  return ctx.db.execute<Recipient>(
    sql`select r.user_id, u.notification_settings
        from (
          select f.follower_id as user_id from follows f
          where f.target_type = 'office' and f.target_id = ${subject.office_id}::uuid
          union
          select d.user_id from declarations d
          where d.office_id = ${subject.office_id}::uuid and d.ended_at is null
        ) r
        join users u on u.id = r.user_id and u.status = 'active'
        where r.user_id <> ${subject.user_id}::uuid and r.user_id > ${after}::uuid
        order by r.user_id
        limit ${NOTIFY_BATCH_SIZE}`,
    'objects',
  );
}

// Steps 4 and 5 for one batch, in the caller's transaction: the rows, and a debounced push for
// each inserted row whose recipient has the push on. Returns the rows inserted.
async function writeDeclarationBatch(
  ctx: JobContext,
  tx: Tx,
  subject: DeclarationSubject,
  batch: readonly Recipient[],
): Promise<number> {
  const row = publicDeclarationRow({
    declarationId: subject.id,
    officeId: subject.office_id,
    declarerId: subject.user_id,
  });
  const rows: NotificationInsert[] = batch.map((recipient) => ({
    ...row,
    id: newId(),
    userId: recipient.user_id,
  }));
  const settings = new Map(
    batch.map((recipient) => [recipient.user_id, recipient.notification_settings]),
  );
  const created = await insertNotificationRows(tx, rows);
  for (const inserted of created) {
    if (resolveNotificationSetting(settings.get(inserted.userId), 'public_declaration', 'push')) {
      await enqueuePushFor(ctx.enqueue, tx, {
        id: inserted.id,
        userId: inserted.userId,
        type: 'public_declaration',
      });
    }
  }
  return created.length;
}

async function publicDeclaration(
  payload: PublicDeclarationEvent,
  ctx: JobContext,
  now: Date,
): Promise<void> {
  const { event } = payload;
  const [subject] = await ctx.db.execute<DeclarationSubject>(
    sql`select d.id, d.user_id, d.office_id, d.is_public, d.ended_at, d.hidden_at,
               u.status as declarer_status,
               exists (select 1 from declarations d2
                       where d2.user_id = d.user_id and d2.office_id = d.office_id
                         and d2.id < d.id and d2.announced_at is not null) as announced_before
        from declarations d join users u on u.id = d.user_id
        where d.id = ${payload.declarationId}::uuid`,
    'objects',
  );
  if (subject === undefined) {
    drop(ctx, event, 'gone');
    return;
  }
  if (!subject.is_public || subject.ended_at !== null || subject.hidden_at !== null) {
    drop(ctx, event, 'not_public');
    return;
  }
  if (subject.announced_before) {
    drop(ctx, event, 'announced');
    return;
  }
  if (subject.declarer_status !== 'active') {
    drop(ctx, event, 'actor_inactive');
    return;
  }

  const totals: Counts = { recipients: 0, inserted: 0 };
  let after = FIRST_USER_ID;
  let first = true;
  for (;;) {
    const batch = await recipientBatch(ctx, subject, after);
    if (batch.length === 0) {
      if (first) {
        await ctx.db.transaction(async (tx) => {
          await markAnnounced(tx, subject.id, now);
        });
      }
      break;
    }
    const announce = first;
    const inserted = await ctx.db.transaction(async (tx) => {
      if (announce) {
        await markAnnounced(tx, subject.id, now);
      }
      return writeDeclarationBatch(ctx, tx, subject, batch);
    });
    first = false;
    totals.recipients += batch.length;
    totals.inserted += inserted;
    ctx.log.info('notify.event.batch', { notifyEvent: event, recipients: batch.length, inserted });
    await ctx.touch();
    if (ctx.signal.aborted) {
      throw new RetryableJobError('shutdown');
    }
    const last = batch.at(-1);
    if (batch.length < NOTIFY_BATCH_SIZE || last === undefined) {
      break;
    }
    after = last.user_id;
  }
  finish(ctx, event, totals);
}

type ChangedSubject = {
  id: string;
  user_id: string;
  office_id: string;
  election_id: string | null;
  ended_at: unknown;
  status: string;
  notification_settings: unknown;
  next_election_id: string | null;
  bundle_status: string | null;
};

async function deadlineChanged(
  payload: DeadlineChangedEvent,
  ctx: JobContext,
  now: Date,
): Promise<void> {
  const { event } = payload;
  const [subject] = await ctx.db.execute<ChangedSubject>(
    sql`select d.id, d.user_id, d.office_id, d.election_id, d.ended_at,
               u.status, u.notification_settings, o.next_election_id,
               (select b.status from data_bundles b where b.id = ${payload.bundleId}::uuid) as bundle_status
        from declarations d
        join users u on u.id = d.user_id
        join offices o on o.id = d.office_id
        where d.id = ${payload.declarationId}::uuid`,
    'objects',
  );
  if (subject === undefined) {
    drop(ctx, event, 'gone');
    return;
  }
  if (subject.office_id !== payload.officeId) {
    drop(ctx, event, 'office_mismatch');
    return;
  }
  if (subject.ended_at !== null) {
    drop(ctx, event, 'ended');
    return;
  }
  // A reverted bundle cancels its notices.
  if (payload.bundleId !== null && subject.bundle_status !== 'loaded') {
    drop(ctx, event, 'bundle_not_loaded');
    return;
  }
  if (subject.status !== 'active') {
    drop(ctx, event, 'recipient_inactive');
    return;
  }

  // An admin correction names no election: the declaration's, else the office's next, else the
  // office itself (D-432).
  const electionId = payload.electionId ?? subject.election_id ?? subject.next_election_id;
  const row: NotificationInsert = {
    id: newId(),
    userId: subject.user_id,
    ...deadlineChangedRow({
      targetType: electionId === null ? 'office' : 'election',
      targetId: electionId ?? subject.office_id,
      officeId: subject.office_id,
      declarationId: subject.id,
      bundleId: payload.bundleId,
      changes: payload.changes,
      utcDate: utcDateOf(now),
    }),
  };
  // One sentence per field in the email, whichever tracks changed it.
  const fields = [...new Set(payload.changes.map((change) => change.field))];
  const settings = subject.notification_settings;
  const inserted = await ctx.db.transaction(async (tx) => {
    const created = await insertNotificationRows(tx, [row]);
    for (const notification of created) {
      if (resolveNotificationSetting(settings, 'deadline_changed', 'push')) {
        await enqueuePushFor(ctx.enqueue, tx, {
          id: notification.id,
          userId: notification.userId,
          type: 'deadline_changed',
        });
      }
      if (resolveNotificationSetting(settings, 'deadline_changed', 'email')) {
        await ctx.enqueue(
          'notify.email',
          { template: 'deadline_changed', notificationId: notification.id, fields },
          { tx },
        );
      }
    }
    return created.length;
  });
  finish(ctx, event, { recipients: 1, inserted });
}

async function accountNotice(
  payload: AccountNoticeEvent,
  ctx: JobContext,
  now: Date,
): Promise<void> {
  const { event, kind } = payload;
  // The other kinds arrive with the milestones that raise them.
  if (kind !== 'export_ready') {
    ctx.log.warn('notify.event.unsupported', { notifyEvent: event, kind });
    return;
  }
  if (payload.subjectType !== 'export') {
    drop(ctx, event, 'gone');
    return;
  }
  const [subject] = await ctx.db.execute<{ id: string; user_id: string; status: string }>(
    sql`select id, user_id, status from data_exports where id = ${payload.subjectId}::uuid`,
    'objects',
  );
  if (subject === undefined) {
    drop(ctx, event, 'gone');
    return;
  }
  if (subject.user_id !== payload.userId) {
    drop(ctx, event, 'not_mine');
    return;
  }
  if (subject.status !== 'ready') {
    drop(ctx, event, 'not_ready');
    return;
  }
  const [recipient] = await ctx.db.execute<{ status: string; notification_settings: unknown }>(
    sql`select status, notification_settings from users where id = ${payload.userId}::uuid`,
    'objects',
  );
  if (recipient?.status !== 'active') {
    drop(ctx, event, 'recipient_inactive');
    return;
  }

  const row: NotificationInsert = {
    id: newId(),
    userId: payload.userId,
    ...accountNoticeRow({
      recipientId: payload.userId,
      kind,
      subjectType: 'export',
      subjectId: subject.id,
      utcDate: utcDateOf(now),
    }),
  };
  // No email: only suspensions and restorations are emailed.
  const inserted = await ctx.db.transaction(async (tx) => {
    const created = await insertNotificationRows(tx, [row]);
    for (const notification of created) {
      if (resolveNotificationSetting(recipient.notification_settings, 'account_notice', 'push')) {
        await enqueuePushFor(ctx.enqueue, tx, {
          id: notification.id,
          userId: notification.userId,
          type: 'account_notice',
        });
      }
    }
    return created.length;
  });
  finish(ctx, event, { recipients: 1, inserted });
}

// A removal request due within this many milliseconds gets the `2h` reminder, else the `12h` one.
const REMOVAL_DUE_SHORT_MS = 2 * 60 * 60 * 1000; // J-reports.sla step 2

// The window of a `removal_due` alert, read from the request when the job runs: the event carries
// none. Null when the request is gone.
async function removalDueWindow(
  ctx: JobContext,
  requestId: string,
  now: Date,
): Promise<'12h' | '2h' | null> {
  const [request] = await ctx.db.execute<{ due_at: string | Date }>(
    sql`select due_at from removal_requests where id = ${requestId}::uuid`,
    'objects',
  );
  if (request === undefined) {
    return null;
  }
  const dueAt = new Date(request.due_at).getTime();
  return dueAt - now.getTime() <= REMOVAL_DUE_SHORT_MS ? '2h' : '12h';
}

// Every active admin, one batch keyset by user id.
async function adminBatch(ctx: JobContext, after: string): Promise<{ user_id: string }[]> {
  return ctx.db.execute<{ user_id: string }>(
    sql`select id as user_id from users
        where role = 'admin' and status = 'active' and id > ${after}::uuid
        order by id
        limit ${NOTIFY_BATCH_SIZE}`,
    'objects',
  );
}

// An alert to every active admin, written for its dedupe and its record and delivered by email
// only: no push, and the recipients' settings are ignored (D-801). It reads no table of the
// subject's feature; only a `removal_due` alert reads its request's due time.
async function adminAlert(payload: AdminAlertEvent, ctx: JobContext, now: Date): Promise<void> {
  const { event, kind } = payload;
  let window: '12h' | '2h' | null = null;
  if (kind === 'removal_due') {
    window = await removalDueWindow(ctx, payload.subjectId, now);
    if (window === null) {
      drop(ctx, event, 'gone');
      return;
    }
  }
  const row = adminAlertRow({
    kind,
    subjectType: payload.subjectType,
    subjectId: payload.subjectId,
    utcDate: utcDateOf(now),
    window,
  });

  const totals: Counts = { recipients: 0, inserted: 0 };
  let after = FIRST_USER_ID;
  for (;;) {
    const batch = await adminBatch(ctx, after);
    if (batch.length === 0) {
      break;
    }
    const inserted = await ctx.db.transaction(async (tx) => {
      const created = await insertNotificationRows(
        tx,
        batch.map((admin) => ({ ...row, id: newId(), userId: admin.user_id })),
      );
      for (const notification of created) {
        await ctx.enqueue(
          'notify.email',
          { template: 'admin_alert', notificationId: notification.id },
          { tx },
        );
      }
      return created.length;
    });
    totals.recipients += batch.length;
    totals.inserted += inserted;
    const last = batch.at(-1);
    if (batch.length < NOTIFY_BATCH_SIZE || last === undefined) {
      break;
    }
    after = last.user_id;
  }
  finish(ctx, event, totals);
}

/**
 * J-notify.event: turns one domain event into notification rows, with the push of each inserted
 * row and, for a changed deadline, its email, in the transaction that writes the row. A retry
 * re-reads and inserts nothing twice (`notifications_one_dedupe`). Logs counts and enum values
 * only: no id but the job's own, no handle and no office.
 */
export const notifyEvent: JobDefinition<'notify.event'> = {
  name: 'notify.event',
  queue: QUEUE_OPTIONS['notify.event'].queue,
  work: QUEUE_OPTIONS['notify.event'].work,
  async handle(payload, ctx) {
    const now = ctx.now();
    switch (payload.event) {
      case 'public_declaration':
        return publicDeclaration(payload, ctx, now);
      case 'deadline_changed':
        return deadlineChanged(payload, ctx, now);
      case 'account_notice':
        return accountNotice(payload, ctx, now);
      case 'admin_alert':
        return adminAlert(payload, ctx, now);
      case 'like':
      case 'comment_live':
      case 'repost':
      case 'follow':
      case 'post_live':
      case 'report_decided':
        // Sent before their notification steps are built; each step replaces its arm.
        ctx.log.warn('notify.event.unsupported', { notifyEvent: payload.event });
        return;
      default:
        return assertNever(payload);
    }
  },
};
