import {
  DeadlineChangedTargetSchema,
  DeadlineReminderTargetSchema,
  targetSchemaFor,
  declarations,
  jurisdictions,
  notifications,
  offices,
  users,
} from '@citizenrun/db';
import type { Db } from '@citizenrun/db';
import { SuspendedReasonSchema, localDateTimeIn } from '@citizenrun/shared';
import type { AccountNoticeKind, SuspendedReason } from '@citizenrun/shared';
import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import { currentDeadline, loadReminderElections } from './reminder-deadline.ts';
import type { Confidence } from './reminder-deadline.ts';

/** What a deadline email reads from current rows when it is sent */
export type DeadlineEmailFacts = {
  userId: string;
  user: {
    email: string | null;
    emailStatus: string;
    status: string;
    locale: string;
    notificationSettings: unknown;
  };
  office: { title: string; slug: string; timezone: string | null };
  /** The recipient's declaration on the office: the target's for a change, the open one for a reminder. */
  declaration: { isOpen: boolean; isPublic: boolean; nameInAlerts: boolean } | null;
  /** `deadline_reminder` only: the deadline as current rows state it; null when none does. */
  reminder: { electionId: string; closesOn: string; closesTime: string | null } | null;
  /** The selected track, `deadline_reminder` only. */
  track: { confidence: Confidence; sourceUrl: string | null } | null;
};

const DECLARATION_COLUMNS = {
  endedAt: declarations.endedAt,
  isPublic: declarations.isPublic,
  nameInAlerts: declarations.nameInAlerts,
  ballotLine: declarations.ballotLine,
};

/**
 * The facts of one deadline email, read when it is sent at `now`. Null when the notification is gone or is
 * not of the template's type.
 */
export async function loadDeadlineEmailFacts(
  db: Db,
  notificationId: string,
  template: 'deadline_reminder' | 'deadline_changed',
  now: Date,
): Promise<DeadlineEmailFacts | null> {
  const [row] = await db
    .select({
      type: notifications.type,
      target: notifications.target,
      userId: notifications.userId,
      email: users.email,
      emailStatus: users.emailStatus,
      status: users.status,
      locale: users.locale,
      notificationSettings: users.notificationSettings,
    })
    .from(notifications)
    .innerJoin(users, eq(users.id, notifications.userId))
    .where(eq(notifications.id, notificationId));
  if (row?.type !== template) {
    return null;
  }

  // A stored target the builders did not write is a defect: it throws and the job dead-letters.
  const reminderTarget =
    template === 'deadline_reminder' ? DeadlineReminderTargetSchema.parse(row.target) : null;
  const changedTarget =
    template === 'deadline_changed' ? DeadlineChangedTargetSchema.parse(row.target) : null;
  const officeId = reminderTarget?.office_id ?? changedTarget?.office_id;
  if (officeId === undefined) {
    return null;
  }

  const [office] = await db
    .select({
      title: offices.title,
      slug: offices.slug,
      timezone: jurisdictions.timezone,
    })
    .from(offices)
    .innerJoin(jurisdictions, eq(jurisdictions.id, offices.jurisdictionId))
    .where(eq(offices.id, officeId));
  if (office === undefined) {
    return null;
  }

  // A change names its declaration; a reminder reads the recipient's open declaration on the office.
  const [declaration] = await db
    .select(DECLARATION_COLUMNS)
    .from(declarations)
    .where(
      changedTarget === null
        ? and(
            eq(declarations.userId, row.userId),
            eq(declarations.officeId, officeId),
            isNull(declarations.endedAt),
          )
        : and(
            eq(declarations.id, changedTarget.declaration_id),
            eq(declarations.userId, row.userId),
          ),
    )
    .orderBy(asc(declarations.id))
    .limit(1);

  // The deadline as it stands now: the stored one may have moved since the row was written.
  const deadline =
    reminderTarget === null
      ? null
      : currentDeadline(
          (await loadReminderElections(db, [reminderTarget.id])).get(reminderTarget.id),
          { closesOn: reminderTarget.closes_on, closesTime: reminderTarget.closes_time },
          declaration === undefined ? null : { ballotLine: declaration.ballotLine },
          localDateTimeIn(office.timezone, now).date,
        );
  const reminder: DeadlineEmailFacts['reminder'] =
    reminderTarget === null || deadline === null
      ? null
      : {
          electionId: reminderTarget.id,
          closesOn: deadline.closesOn,
          closesTime: deadline.closesTime,
        };

  return {
    userId: row.userId,
    user: {
      email: row.email,
      emailStatus: row.emailStatus,
      status: row.status,
      locale: row.locale,
      notificationSettings: row.notificationSettings,
    },
    office: { title: office.title, slug: office.slug, timezone: office.timezone },
    declaration:
      declaration === undefined
        ? null
        : {
            isOpen: declaration.endedAt === null,
            isPublic: declaration.isPublic,
            nameInAlerts: declaration.nameInAlerts,
          },
    reminder,
    track: deadline?.track ?? null,
  };
}

/** What an account notice email reads when it is sent: the recipient and the stored notice. */
export type AccountNoticeEmailFacts = {
  userId: string;
  user: {
    email: string | null;
    emailStatus: string;
    status: string;
    locale: string;
    notificationSettings: unknown;
    suspendedReason: SuspendedReason | null;
  };
  notice: AccountNoticeKind;
};

/**
 * The facts of one account notice email, read when it is sent: the notice from the stored target
 * and the suspension reason from the user's row now. Null when the notification is gone or is not
 * an account notice.
 */
export async function loadAccountNoticeEmailFacts(
  db: Db,
  notificationId: string,
): Promise<AccountNoticeEmailFacts | null> {
  // index: notifications_pkey; users_pkey
  const [row] = await db
    .select({
      type: notifications.type,
      target: notifications.target,
      userId: notifications.userId,
      email: users.email,
      emailStatus: users.emailStatus,
      status: users.status,
      locale: users.locale,
      notificationSettings: users.notificationSettings,
      suspendedReason: users.suspendedReason,
    })
    .from(notifications)
    .innerJoin(users, eq(users.id, notifications.userId))
    .where(eq(notifications.id, notificationId));
  if (row?.type !== 'account_notice') {
    return null;
  }
  // A stored target the builders did not write is a defect: it throws and the job dead-letters.
  const target = targetSchemaFor('account_notice').parse(row.target);
  const reason = SuspendedReasonSchema.safeParse(row.suspendedReason);
  return {
    userId: row.userId,
    user: {
      email: row.email,
      emailStatus: row.emailStatus,
      status: row.status,
      locale: row.locale,
      notificationSettings: row.notificationSettings,
      suspendedReason: reason.success ? reason.data : null,
    },
    notice: target.notice,
  };
}

/** What a removal outcome email reads: the request's number, decision, contact and send mark. */
export type RemovalOutcomeFacts = {
  number: number;
  status: string;
  /** Null once the requester's details were cleared. */
  requesterContact: string | null;
  outcomeSentAt: Date | null;
};

/** The removal request a `removal_outcome` email is about; null when it is gone. */
export async function loadRemovalOutcomeFacts(
  db: Db,
  requestId: string,
): Promise<RemovalOutcomeFacts | null> {
  // index: removal_requests_pkey
  const [row] = await db.execute<{
    number: string | number;
    status: string;
    requester_contact: string | null;
    outcome_sent_at: string | Date | null;
  }>(
    sql`select number, status, requester_contact, outcome_sent_at
        from removal_requests where id = ${requestId}::uuid`,
    'objects',
  );
  if (row === undefined) {
    return null;
  }
  return {
    number: Number(row.number),
    status: row.status,
    requesterContact: row.requester_contact,
    outcomeSentAt: row.outcome_sent_at === null ? null : new Date(row.outcome_sent_at),
  };
}
