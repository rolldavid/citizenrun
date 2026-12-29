import {
  DeadlineChangedTargetSchema,
  DeadlineReminderTargetSchema,
  GovernmentEndsTargetSchema,
  currentDeadline,
  governmentEndSourceSql,
  loadReminderElections,
  targetSchemaFor,
  declarations,
  jurisdictions,
  notifications,
  officeZoneSql,
  reminderUnsettled,
  offices,
  users,
} from '@citizenrun/db';
import type { Confidence, Db } from '@citizenrun/db';
import { SuspendedReasonSchema, localDateTimeIn } from '@citizenrun/shared';
import type { AccountNoticeKind, SuspendedReason } from '@citizenrun/shared';
import { and, eq, sql } from 'drizzle-orm';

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
  /** The recipient's declaration the notification was written for, open or ended; null for a follower's. */
  declaration: { isOpen: boolean; isPublic: boolean; nameInAlerts: boolean } | null;
  /** `deadline_reminder` only: the deadline as current rows state it; null when none does. */
  reminder: {
    electionId: string;
    closesOn: string;
    closesTime: string | null;
    /** Sources differ on the day: the email says so and names none. */
    unsettled: boolean;
  } | null;
  /** `government_ends` only: the last day of the government as a source states it now; null when none does. */
  governmentEnd: { endsOn: string; ended: boolean; sourceUrl: string } | null;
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
  template: 'deadline_reminder' | 'deadline_changed' | 'government_ends',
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
  const endsTarget =
    template === 'government_ends' ? GovernmentEndsTargetSchema.parse(row.target) : null;
  const officeId = reminderTarget?.office_id ?? changedTarget?.office_id ?? endsTarget?.office_id;
  if (officeId === undefined) {
    return null;
  }

  const [office] = await db
    .select({
      title: offices.title,
      slug: offices.slug,
      timezone: sql<string | null>`${officeZoneSql('jurisdictions')}`,
      governmentEndsOn: jurisdictions.endedOn,
      governmentEndSource: sql<string | null>`${governmentEndSourceSql('jurisdictions')}`,
    })
    .from(offices)
    .innerJoin(jurisdictions, eq(jurisdictions.id, offices.jurisdictionId))
    .where(eq(offices.id, officeId));
  if (office === undefined) {
    return null;
  }

  // The very declaration the notification names: a newer one on the office does not stand in for it.
  const declarationId =
    reminderTarget?.declaration_id ?? changedTarget?.declaration_id ?? endsTarget?.id ?? null;
  // index: declarations_pkey
  const [declaration] =
    declarationId === null
      ? []
      : await db
          .select(DECLARATION_COLUMNS)
          .from(declarations)
          .where(
            and(
              eq(declarations.id, declarationId),
              eq(declarations.userId, row.userId),
              eq(declarations.officeId, officeId),
            ),
          );

  // The deadline as it stands now: the stored one may have moved since the row was written.
  const election =
    reminderTarget === null
      ? undefined
      : (await loadReminderElections(db, [reminderTarget.id])).get(reminderTarget.id);
  const run = declaration === undefined ? null : { ballotLine: declaration.ballotLine };
  const unsettled = reminderTarget?.unsettled === true;
  const stored =
    reminderTarget === null
      ? null
      : { closesOn: reminderTarget.closes_on, closesTime: reminderTarget.closes_time };
  const today = localDateTimeIn(office.timezone, now).date;
  // The email of an unsettled day is sent only while it is not settled.
  const deadline =
    stored === null
      ? null
      : !unsettled
        ? currentDeadline(election, stored, run, today)
        : reminderUnsettled(election, stored.closesOn, run, today)
          ? { ...stored, track: null }
          : null;
  const reminder: DeadlineEmailFacts['reminder'] =
    reminderTarget === null || deadline === null
      ? null
      : {
          electionId: reminderTarget.id,
          closesOn: deadline.closesOn,
          closesTime: deadline.closesTime,
          unsettled,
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
    governmentEnd:
      endsTarget === null || office.governmentEndsOn === null || office.governmentEndSource === null
        ? null
        : {
            endsOn: office.governmentEndsOn,
            ended: office.governmentEndsOn <= localDateTimeIn(office.timezone, now).date,
            sourceUrl: office.governmentEndSource,
          },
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
