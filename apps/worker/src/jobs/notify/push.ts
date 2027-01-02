import { drawnByEveryApp, listedNotificationSql } from '@citizenrun/db';
import type { NoticeReader, Tx } from '@citizenrun/db';
import {
  BRAND,
  assertNever,
  clientHasChats,
  createI18n,
  ignoresQuietHours,
  newId,
  resolveNotificationSetting,
  uuidFloor,
} from '@citizenrun/shared';
import type { JobPayload } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { JobContext } from '../../context.ts';
import type { NotificationsT } from '../../lib/email/render.ts';
import { dbForPushes } from '../../lib/db.ts';
import type { PushMessage, PushTicket } from '../../lib/push.ts';
import { renderPush } from '../../lib/push-text/render.ts';
import type { PushRow } from '../../lib/push-text/render.ts';
import { QUEUE_OPTIONS } from '../../queue-options.ts';
import type { JobDefinition } from '../types.ts';
import {
  PUSH_CREDENTIALS_THROTTLE_SECONDS,
  PUSH_GROUP_MAX_ROWS,
  PUSH_GROUP_WINDOW_MS,
  PUSH_RECEIPTS_DELAY_SECONDS,
  PUSH_RECEIPTS_MAX_IDS,
  pushPriorityOf,
} from './batching.ts';
import { loadPushRows } from './push-load.ts';
import { pushGroupActive } from './push-group-active.ts';
import { pushMessage } from './push-message.ts';
import { pushSignedOut } from './push-signed-out.ts';
import { pushWaiting } from './push-waiting.ts';
import { pushWanted } from './push-wanted.ts';
import type { StoredNotification } from './push-load.ts';
import { splitByQuietHours } from './quiet-hours.ts';
import type { QuietTokenRow } from './quiet-hours.ts';

type NotifyPushPayload = JobPayload<'notify.push'>;
type NotificationPush = Extract<NotifyPushPayload, { kind: 'notification' }>;
type GroupPush = Extract<NotifyPushPayload, { kind: 'group' }>;

/** The notification types that are pushed; an admin alert never is (D-801). */
type PushType = PushRow['type'];

const PUSH_TYPES: ReadonlySet<string> = new Set<PushType>([
  'like',
  'comment',
  'reply',
  'repost',
  'follow',
  'tag',
  'help_offer',
  'claim_decision',
  'report_outcome',
  'public_declaration',
  'new_filing',
  'candidacy_changed',
  'claim_prompt',
  'new_registration',
  'new_vote',
  'new_money',
  'result_certified',
  'holder_changed',
  'deadline_reminder',
  'deadline_changed',
  'government_ends',
  'account_notice',
  'group_invited',
  'room_reply',
]);

// What an app cannot draw is settled for each device (loadTokens).
const ANY_APP: NoticeReader = { hasChats: true };

function isPushType(type: string): type is PushType {
  return PUSH_TYPES.has(type);
}

// One instance per process, made on first use: importing this file starts nothing.
let i18n: ReturnType<typeof createI18n> | null = null;

/** The notifications text in the recipient's locale; a locale with no catalog falls back to English. */
export function translatorFor(locale: string): NotificationsT {
  i18n ??= createI18n({ lng: 'en' });
  return i18n.getFixedT(locale);
}

export type Recipient = {
  id: string;
  status: string;
  locale: string;
  notification_settings: unknown;
};

/** The user a push goes to, or null when there is none. */
export async function loadRecipient(ctx: JobContext, userId: string): Promise<Recipient | null> {
  const [user] = await ctx.db.execute<Recipient>(
    sql`select id, status, locale, notification_settings from users where id = ${userId}::uuid`,
    'objects',
  );
  return user ?? null;
}

/**
 * The recipient's devices, restricted to `sessionIds` when given, and for a `type` an older app does not
 * know to those whose app draws it; index push_tokens_user.
 */
export async function loadTokens(
  ctx: JobContext,
  userId: string,
  sessionIds: readonly string[] | null,
  type: string,
): Promise<QuietTokenRow[]> {
  const sessions =
    sessionIds === null ? sql`` : sql` and session_id = any(${sql.param(sessionIds)}::uuid[])`;
  const rows = await ctx.db.execute<{
    token: string;
    session_id: string;
    timezone: string | null;
    platform: 'ios' | 'android' | 'web';
    client_version: string | null;
  }>(
    sql`select token, session_id, timezone, platform, client_version from push_tokens
        where user_id = ${userId}::uuid${sessions}
        order by token`,
    'objects',
  );
  const draws = (row: (typeof rows)[number]): boolean =>
    drawnByEveryApp(type) || clientHasChats(row.platform, row.client_version, ctx.chatsClientMin);
  return rows.filter(draws).map((row) => ({
    token: row.token,
    sessionId: row.session_id,
    timezone: row.timezone,
  }));
}

/** What one push sends and records: the devices, the rendered rows and the deferred re-sends. */
type Delivery = {
  type: PushType;
  tokens: readonly QuietTokenRow[];
  rows: readonly PushRow[];
  /** The rows the push carries; `pushed_at` is set on them. */
  carried: readonly string[];
  /** The notification id the ticket rows name: the row, or the newest row of a group. */
  ticketNotificationId: string;
  /** Re-sends of a `notification` push for the quiet devices, made with the tickets. */
  deferred: ReadonlyArray<{ at: Date; payload: NotificationPush }>;
  locale: string;
};

type TicketOutcome = { ticketRowIds: string[]; ok: number; errors: number; credentials: boolean };

/** One built send: the messages, what the tickets name and carry, and the deferred re-sends. */
export type PushSend = {
  /** What the `push.sent` line names: the notification type, or `message`. */
  type: string;
  messages: readonly PushMessage[];
  /** The notification id the ticket rows name; null for a message push. */
  ticketNotificationId: string | null;
  /** The notification rows the push carries; `pushed_at` is set on them. */
  carried: readonly string[];
  /** Re-sends of this push for the quiet devices, made with the tickets. */
  deferred: ReadonlyArray<{ at: Date; payload: NotifyPushPayload }>;
};

// Step 7 for one ticket: its row, the dead token's delete, or the error's record. The token is
// the `to` of the message at the ticket's index, never read from the ticket.
async function recordTicket(
  ctx: JobContext,
  tx: Tx,
  ticket: PushTicket,
  token: string,
  notificationId: string | null,
  now: Date,
  outcome: TicketOutcome,
): Promise<void> {
  if (ticket.status === 'ok') {
    outcome.ok += 1;
    // A token deleted since the read leaves its ticket unrecorded instead of failing the batch.
    const [row] = await tx.execute<{ id: string }>(
      sql`insert into push_tickets (id, ticket_id, token, notification_id, sent_at)
          select ${newId()}::uuid, ${ticket.ticketId}, ${token}, ${notificationId}::uuid,
                 ${now.toISOString()}::timestamptz
          where exists (select 1 from push_tokens where token = ${token})
          on conflict (ticket_id) do nothing
          returning id`,
      'objects',
    );
    if (row !== undefined) {
      outcome.ticketRowIds.push(row.id);
    }
    return;
  }
  outcome.errors += 1;
  switch (ticket.code) {
    case 'DeviceNotRegistered':
      // At once (D-247); its tickets cascade.
      await tx.execute(sql`delete from push_tokens where token = ${token}`);
      return;
    case 'OtherProject':
      // It would have every request it is in refused. An app of ours stores its token again when it opens.
      await tx.execute(sql`delete from push_tokens where token = ${token}`);
      ctx.log.warn('push.ticket_error', { errorCode: ticket.code });
      return;
    case 'InvalidCredentials':
    case 'MismatchSenderId':
      outcome.credentials = true;
      return;
    case 'MessageTooBig':
    case 'MessageRateExceeded':
    case 'other':
      ctx.log.warn('push.ticket_error', { errorCode: ticket.code });
      return;
    default:
      assertNever(ticket.code);
  }
}

// Step 5: build each device's message, then send and record.
async function deliver(ctx: JobContext, delivery: Delivery, now: Date): Promise<void> {
  const t = translatorFor(delivery.locale);
  const rendered = renderPush(delivery.rows, {
    t,
    now,
    supportEmail: BRAND.contacts.supportEmail,
    locale: delivery.locale,
  });
  await sendAndRecord(
    ctx,
    {
      type: delivery.type,
      messages: delivery.tokens.map((token) => ({ to: token.token, ...rendered })),
      ticketNotificationId: delivery.ticketNotificationId,
      carried: delivery.carried,
      deferred: delivery.deferred,
    },
    now,
  );
}

/**
 * Steps 6 to 9: send, then record the tickets, `pushed_at`, the deferred re-sends, the credentials
 * alert and the receipts jobs in one transaction after the send returned.
 */
export async function sendAndRecord(ctx: JobContext, send: PushSend, now: Date): Promise<void> {
  const { type, messages } = send;
  const tickets = await ctx.push.send(messages, ctx.signal);

  const outcome: TicketOutcome = { ticketRowIds: [], ok: 0, errors: 0, credentials: false };
  await ctx.db.transaction(async (tx) => {
    for (const [index, message] of messages.entries()) {
      const ticket = tickets[index];
      if (ticket !== undefined) {
        await recordTicket(ctx, tx, ticket, message.to, send.ticketNotificationId, now, outcome);
      }
    }
    if (send.carried.length > 0) {
      await tx.execute(
        sql`update notifications set pushed_at = ${now.toISOString()}::timestamptz
            where id = any(${sql.param(send.carried)}::uuid[]) and pushed_at is null`,
      );
    }
    for (const deferred of send.deferred) {
      await ctx.enqueue('notify.push', deferred.payload, {
        tx,
        startAfter: deferred.at,
        priority: pushPriorityOf(type),
      });
    }
    if (outcome.credentials) {
      await raiseCredentialsAlert(ctx, tx);
    }
    for (let start = 0; start < outcome.ticketRowIds.length; start += PUSH_RECEIPTS_MAX_IDS) {
      await ctx.enqueue(
        'notify.push-receipts',
        {
          ticketRowIds: outcome.ticketRowIds.slice(start, start + PUSH_RECEIPTS_MAX_IDS),
          attempt: 1,
        },
        { tx, startAfter: PUSH_RECEIPTS_DELAY_SECONDS },
      );
    }
  });
  ctx.log.info('push.sent', {
    type,
    messages: messages.length,
    ok: outcome.ok,
    errors: outcome.errors,
    deferred: send.deferred.length,
  });
}

/** At most one push credentials alert a UTC day (J-ops.alert's throttle). */
export async function raiseCredentialsAlert(ctx: JobContext, tx: Tx): Promise<void> {
  await ctx.enqueue(
    'ops.alert',
    { kind: 'push_credentials', values: {} },
    { tx, throttle: { seconds: PUSH_CREDENTIALS_THROTTLE_SECONDS, key: 'push_credentials' } },
  );
}

// Step 1's test: whether the recipient's Activity lists the row now.
async function listed(ctx: JobContext, recipientId: string, id: string): Promise<boolean> {
  // index: notifications_pkey
  const rows = await ctx.db.execute<{ one: number }>(
    sql`select 1 as one from notifications n
        where n.id = ${id}::uuid and ${listedNotificationSql(recipientId, ANY_APP)}`,
    'objects',
  );
  return rows.length > 0;
}

async function pushNotification(
  payload: NotificationPush,
  ctx: JobContext,
  now: Date,
): Promise<void> {
  const [row] = await ctx.db.execute<{
    id: string;
    user_id: string;
    type: string;
    actor_id: string | null;
    target: unknown;
    group_key: string | null;
    pushed_at: unknown;
    read: boolean;
  }>(
    sql`select id, user_id, type, actor_id, target, group_key, pushed_at, read_at is not null as read
        from notifications where id = ${payload.notificationId}::uuid`,
    'objects',
  );
  // What was read in Activity meanwhile needs no push.
  if (row === undefined || row.read) {
    return;
  }
  // An admin alert is delivered by email only (D-801).
  if (row.type === 'admin_alert') {
    ctx.log.info('notify.push.skipped', { reason: 'admin_alert' });
    return;
  }
  // Already pushed: a re-sent job for quiet devices carries its sessions and still sends.
  if (row.pushed_at !== null && payload.sessionIds === null) {
    return;
  }
  const recipient = await loadRecipient(ctx, row.user_id);
  if (recipient?.status !== 'active') {
    return;
  }
  if (row.actor_id !== null) {
    const actor = await loadRecipient(ctx, row.actor_id);
    if (actor?.status !== 'active') {
      return;
    }
  }
  // A block either way since the row was written, or a subject no longer shown: Activity does not
  // list the row, nothing is pushed and the row stays unpushed.
  if (!(await listed(ctx, recipient.id, row.id))) {
    return;
  }
  const { type } = row;
  // No other type is pushed.
  if (!isPushType(type)) {
    return;
  }
  if (!pushWanted(recipient.notification_settings, type, row.target)) {
    return;
  }
  const tokens = await loadTokens(ctx, recipient.id, payload.sessionIds, type);
  if (tokens.length === 0) {
    return;
  }

  const split = ignoresQuietHours(type)
    ? { awake: tokens, deferred: [] }
    : splitByQuietHours(tokens, now);
  const deferred = split.deferred.map((group) => ({
    at: group.at,
    payload: {
      kind: 'notification',
      notificationId: row.id,
      sessionIds: group.sessionIds,
    } satisfies NotificationPush,
  }));
  if (split.awake.length === 0) {
    await ctx.db.transaction(async (tx) => {
      for (const resend of deferred) {
        await ctx.enqueue('notify.push', resend.payload, {
          tx,
          startAfter: resend.at,
          priority: pushPriorityOf(type),
        });
      }
    });
    return;
  }

  const stored: StoredNotification = {
    id: row.id,
    type,
    actorId: row.actor_id,
    target: row.target,
    groupKey: row.group_key,
  };
  const rows = await loadPushRows(ctx.db, recipient.id, [stored], ctx.log, now, ctx.flags);
  if (rows.length === 0) {
    return;
  }
  await deliver(
    ctx,
    {
      type,
      tokens: split.awake,
      rows,
      carried: rows.map((pushRow) => pushRow.id),
      ticketNotificationId: row.id,
      deferred,
      locale: recipient.locale,
    },
    now,
  );
}

const groupsRunning = new Map<string, Promise<void>>();

// Two jobs of a user's group can be due together, as after the quiet hours. The second one waits until
// the first has marked what it carried, and finds nothing left.
async function pushGroupInTurn(payload: GroupPush, ctx: JobContext, now: Date): Promise<void> {
  const key = `${payload.userId}:${payload.type}`;
  const before = groupsRunning.get(key) ?? Promise.resolve();
  const mine = before.catch(() => undefined).then(() => pushGroup(payload, ctx, now));
  groupsRunning.set(key, mine);
  try {
    await mine;
  } finally {
    if (groupsRunning.get(key) === mine) {
      groupsRunning.delete(key);
    }
  }
}

async function pushGroup(payload: GroupPush, ctx: JobContext, now: Date): Promise<void> {
  const recipient = await loadRecipient(ctx, payload.userId);
  if (recipient?.status !== 'active') {
    return;
  }
  const floor = uuidFloor(new Date(now.getTime() - PUSH_GROUP_WINDOW_MS));
  const found = await ctx.db.transaction(async (tx) => {
    // Compiling this statement took a hundred times longer than running it.
    await tx.execute(sql`select set_config('jit', 'off', true)`);
    // index: notifications_user
    return tx.execute<{
      id: string;
      type: string;
      actor_id: string | null;
      target: unknown;
      group_key: string | null;
    }>(
      sql`select n.id, n.type, n.actor_id, n.target, n.group_key
          from notifications n
          where n.user_id = ${recipient.id}::uuid and n.id >= ${floor}::uuid and n.type = ${payload.type}
            and n.pushed_at is null and n.read_at is null
            and ${listedNotificationSql(recipient.id, ANY_APP)}
          order by n.id desc
          limit ${PUSH_GROUP_MAX_ROWS}`,
      'objects',
    );
  });
  if (found.length === 0) {
    return;
  }
  const { type } = payload;
  if (!resolveNotificationSetting(recipient.notification_settings, type, 'push')) {
    return;
  }
  const tokens = await loadTokens(ctx, recipient.id, payload.sessionIds, type);
  if (tokens.length === 0) {
    return;
  }
  // A group goes only to the awake devices; when every device is quiet the whole job waits for
  // the earliest end.
  const split = splitByQuietHours(tokens, now);
  const earliest = split.deferred[0];
  if (split.awake.length === 0 && earliest !== undefined) {
    await ctx.enqueue(
      'notify.push',
      { kind: 'group', userId: recipient.id, type, sessionIds: payload.sessionIds },
      { startAfter: earliest.at, priority: pushPriorityOf(type) },
    );
    return;
  }

  const rows = await loadPushRows(
    ctx.db,
    recipient.id,
    found.map((row) => ({
      id: row.id,
      type: row.type,
      actorId: row.actor_id,
      target: row.target,
      groupKey: row.group_key,
    })),
    ctx.log,
    now,
    ctx.flags,
  );
  const newest = rows[0];
  if (newest === undefined) {
    return;
  }
  await deliver(
    ctx,
    {
      type,
      tokens: split.awake,
      rows,
      carried: rows.map((row) => row.id),
      ticketNotificationId: newest.id,
      deferred: [],
      locale: recipient.locale,
    },
    now,
  );
}

/**
 * J-notify.push: sends one notification, a user's batched rows of one type, one message, or that a
 * group or a protected chat has something new, to the user's devices: the push setting, quiet hours by device (a re-sent job, never a timer), the text in
 * the user's locale, tickets stored by row so no payload holds a token, `pushed_at` once the send
 * returned and the receipts job 20 minutes later. An outage throws before anything is written.
 * Logs counts and codes only.
 */
export const notifyPush: JobDefinition<'notify.push'> = {
  name: 'notify.push',
  queue: QUEUE_OPTIONS['notify.push'].queue,
  work: QUEUE_OPTIONS['notify.push'].work,
  async handle(payload, context) {
    const ctx = { ...context, db: dbForPushes(context.db) };
    const now = ctx.now();
    switch (payload.kind) {
      case 'notification':
        return pushNotification(payload, ctx, now);
      case 'group':
        return pushGroupInTurn(payload, ctx, now);
      case 'message':
        return pushMessage(payload, ctx);
      case 'group_active':
        return pushGroupActive(payload, ctx);
      case 'waiting':
        return pushWaiting(payload, ctx);
      case 'signed_out':
        return pushSignedOut(ctx);
      default:
        return assertNever(payload);
    }
  },
};
