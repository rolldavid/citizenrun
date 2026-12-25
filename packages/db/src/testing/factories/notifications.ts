import { newId } from '@citizenrun/shared';
import type { Db } from '../../client.ts';
import { notifications, pushTickets } from '../../schema/notifications.ts';
import type {
  NewNotificationRow,
  NewPushTicketRow,
  NotificationRow,
  PushTicketRow,
} from '../../schema/notifications.ts';
import { idAt } from '../ids.ts';
import { nextSequence } from '../sequence.ts';
import { insertPushToken, insertUser } from './accounts.ts';
import { defaultFactoryContext } from './context.ts';
import type { FactoryContext } from './context.ts';

// The factories of the notification and push tables (TEST-harness-factories). A notification's
// target holds ids and small scalars only, never text.

/** The types whose rows are pinned (the `pinned` column of each type). */
const PINNED_TYPES: ReadonlySet<string> = new Set([
  'deadline_changed',
  'claim_prompt',
  'government_ends',
]);

/** A row id: `idAt(createdAt)` when the time is given, otherwise a new id. */
function rowId(id: string | undefined, createdAt: Date | undefined): string {
  return id ?? (createdAt === undefined ? newId() : idAt(createdAt));
}

/** The overrides of the Notification factory: `type` and `target` are the test's to state. */
export type NotificationOverrides = Partial<NewNotificationRow> &
  Pick<NewNotificationRow, 'type' | 'target'>;

/**
 * A notification of the stated type and target, unread and not pushed, with no actor, group or
 * dedupe key, pinned for the types of PINNED_TYPES only, created at the given
 * `createdAt` or `ctx.now`. Without a `userId` the row names a new id; insertNotification then
 * creates the user.
 */
export function makeNotification(
  overrides: NotificationOverrides,
  ctx: FactoryContext = defaultFactoryContext(),
): NewNotificationRow {
  const createdAt = overrides.createdAt ?? ctx.now;
  return {
    userId: newId(),
    actorId: null,
    groupKey: null,
    dedupeKey: null,
    pinned: PINNED_TYPES.has(overrides.type),
    readAt: null,
    pushedAt: null,
    ...overrides,
    id: rowId(overrides.id, overrides.createdAt),
    createdAt,
  };
}

/** Writes makeNotification, creating its user when none is given; returns the stored row. */
export async function insertNotification(
  db: Db,
  overrides: NotificationOverrides,
  ctx: FactoryContext = defaultFactoryContext(),
): Promise<NotificationRow> {
  const userId = overrides.userId ?? (await insertUser(db, {}, ctx)).id;
  const [row] = await db
    .insert(notifications)
    .values(makeNotification({ ...overrides, userId }, ctx))
    .returning();
  if (row === undefined) {
    throw new Error('The notifications insert returned no row.');
  }
  return row;
}

/**
 * A ticket `fixture-ticket-<seq>` sent at `ctx.now` for no notification. Without a `token` the
 * row names a fixture token; insertPushTicket then creates a push token.
 */
export function makePushTicket(
  overrides: Partial<NewPushTicketRow> = {},
  ctx: FactoryContext = defaultFactoryContext(),
): NewPushTicketRow {
  const seq = nextSequence();
  return {
    ticketId: `fixture-ticket-${String(seq)}`,
    token: `ExponentPushToken[fixture-${String(seq)}]`,
    notificationId: null,
    sentAt: ctx.now,
    ...overrides,
    id: rowId(overrides.id, overrides.createdAt),
  };
}

/** Writes makePushTicket, creating its push token when none is given; returns the stored row. */
export async function insertPushTicket(
  db: Db,
  overrides: Partial<NewPushTicketRow> = {},
  ctx: FactoryContext = defaultFactoryContext(),
): Promise<PushTicketRow> {
  const token = overrides.token ?? (await insertPushToken(db, {}, ctx)).token;
  const [row] = await db
    .insert(pushTickets)
    .values(makePushTicket({ ...overrides, token }, ctx))
    .returning();
  if (row === undefined) {
    throw new Error('The push_tickets insert returned no row.');
  }
  return row;
}
