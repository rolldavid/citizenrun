import {
  DeadlineChangedTargetSchema,
  DeadlineReminderTargetSchema,
  targetSchemaFor,
  declarations,
  filingTracks,
  jurisdictions,
  notifications,
  offices,
  users,
} from '@citizenrun/db';
import type { Db } from '@citizenrun/db';
import { SuspendedReasonSchema } from '@citizenrun/shared';
import type { AccountNoticeKind, SuspendedReason } from '@citizenrun/shared';
import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import { isTrackKind, trackSelected } from './ballot-track.ts';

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
  /** `deadline_reminder` only, from the stored target. */
  reminder: { electionId: string; closesOn: string; closesTime: string | null } | null;
  /** The selected track, `deadline_reminder` only. */
  track: { confidence: 'high' | 'medium' | 'low'; sourceUrl: string | null } | null;
};

function isConfidence(value: string): value is 'high' | 'medium' | 'low' {
  return value === 'high' || value === 'medium' || value === 'low';
}

const DECLARATION_COLUMNS = {
  endedAt: declarations.endedAt,
  isPublic: declarations.isPublic,
  nameInAlerts: declarations.nameInAlerts,
  ballotLine: declarations.ballotLine,
};

// The track of the reminder's election closing on its stored date that the ballot line selects,
// the declarer's own before the incumbent track (which every line keeps beside its own), else the
// first such track, else null: the stored date and time already hold the headline values.
async function selectedTrack(
  db: Db,
  reminder: { electionId: string; closesOn: string },
  ballotLine: string | null,
  partisan: boolean | null,
): Promise<DeadlineEmailFacts['track']> {
  // Every track of the election: which one the line selects depends on all of them (D-959).
  // index: filing_tracks_track_key
  const tracks = await db
    .select({
      track: filingTracks.track,
      closesOn: filingTracks.closesOn,
      confidence: filingTracks.confidence,
      sourceUrl: filingTracks.sourceUrl,
    })
    .from(filingTracks)
    .where(eq(filingTracks.electionId, reminder.electionId))
    .orderBy(asc(filingTracks.track));
  const kinds = tracks.map((row) => row.track);
  const rows = tracks.filter((row) => row.closesOn === reminder.closesOn);
  const selected = rows.filter(
    (row) => isTrackKind(row.track) && trackSelected(ballotLine, partisan, row.track, kinds),
  );
  const chosen = selected.find((row) => row.track !== 'incumbent') ?? selected[0] ?? rows[0];
  if (chosen === undefined || !isConfidence(chosen.confidence)) {
    return null;
  }
  return { confidence: chosen.confidence, sourceUrl: chosen.sourceUrl };
}

/**
 * The facts of one deadline email, read when it is sent. Null when the notification is gone or is
 * not of the template's type.
 */
export async function loadDeadlineEmailFacts(
  db: Db,
  notificationId: string,
  template: 'deadline_reminder' | 'deadline_changed',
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
      partisan: offices.partisan,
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

  const reminder: DeadlineEmailFacts['reminder'] =
    reminderTarget === null
      ? null
      : {
          electionId: reminderTarget.id,
          closesOn: reminderTarget.closes_on,
          closesTime: reminderTarget.closes_time,
        };
  const track =
    reminder === null
      ? null
      : await selectedTrack(db, reminder, declaration?.ballotLine ?? null, office.partisan);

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
    track,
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
