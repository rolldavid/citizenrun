import {
  accountNoticeRow,
  adminAlertRow,
  claimDecisionRow,
  claimPromptRow,
  commentRow,
  deadlineChangedRow,
  electionStandsSql,
  emitEvent,
  feedOpen,
  followRow,
  governmentEndedOnSql,
  governmentEndSourceSql,
  governmentEndsRow,
  helpOfferRow,
  insertNotificationRows,
  likeRow,
  newFilingRow,
  newMoneyRow,
  newRegistrationRow,
  newVoteRow,
  officeTodaySql,
  publicDeclarationRow,
  replyRow,
  reportOutcomeRow,
  repostRow,
  tagRow,
} from '@citizenrun/db';
import type { Db, NotificationInsert, NotificationRowInput, Tx } from '@citizenrun/db';
import { assertNever, newId, noticeWanted, resolveNotificationSetting } from '@citizenrun/shared';
import type { AccountNoticeKind, DeadlineChange, JobPayload } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { JobContext } from '../../context.ts';
import { QUEUE_OPTIONS } from '../../queue-options.ts';
import { RetryableJobError } from '../types.ts';
import type { JobDefinition } from '../types.ts';
import { lineElectionId } from './ballot-track.ts';
import type { UpcomingElection } from './ballot-track.ts';
import { NOTIFY_BATCH_SIZE, enqueuePushFor } from './batching.ts';
import { bundleAllows } from './bundle-wait.ts';
import { moneyFollowerBatch, readMoneyOffices } from './money-recipients.ts';
import { readFilingSubject, readNewCandidacy } from './new-candidacy.ts';
import {
  holderNews,
  newsFollowerBatch,
  readTold,
  resultNews,
  rowsFor,
} from './office-news-rows.ts';
import type { OfficeNews } from './office-news-rows.ts';
import { editionBefore, groupBy, readCertifiedResults, readNewHolders } from './office-news.ts';
import { adminRecipients, socialRecipient, tagRecipients } from './social-recipients.ts';
import type { Recipient as SocialRecipient } from './social-recipients.ts';
import { stillChanged } from './still-changed.ts';
import { planVote, readVoteOffices, voteFollowerBatch } from './vote-recipients.ts';

type NotifyEventPayload = JobPayload<'notify.event'>;
type PublicDeclarationEvent = Extract<NotifyEventPayload, { event: 'public_declaration' }>;
type DeadlineChangedEvent = Extract<NotifyEventPayload, { event: 'deadline_changed' }>;
type GovernmentEndsEvent = Extract<NotifyEventPayload, { event: 'government_ends' }>;
type AccountNoticeEvent = Extract<NotifyEventPayload, { event: 'account_notice' }>;
type AdminAlertEvent = Extract<NotifyEventPayload, { event: 'admin_alert' }>;
type LikeEvent = Extract<NotifyEventPayload, { event: 'like' }>;
type CommentLiveEvent = Extract<NotifyEventPayload, { event: 'comment_live' }>;
type FollowEvent = Extract<NotifyEventPayload, { event: 'follow' }>;
type RepostEvent = Extract<NotifyEventPayload, { event: 'repost' }>;
type PostLiveEvent = Extract<NotifyEventPayload, { event: 'post_live' }>;
type ReportDecidedEvent = Extract<NotifyEventPayload, { event: 'report_decided' }>;
type NewCandidacyEvent = Extract<NotifyEventPayload, { event: 'new_candidacy' }>;
type NewRegistrationEvent = Extract<NotifyEventPayload, { event: 'new_registration' }>;
type NewVotesEvent = Extract<NotifyEventPayload, { event: 'new_votes' }>;
type NewMoneyEvent = Extract<NotifyEventPayload, { event: 'new_money' }>;
type OfficeNewsEvent = Extract<NotifyEventPayload, { event: 'office_news' }>;
type HelpOfferEvent = Extract<NotifyEventPayload, { event: 'help_offer' }>;
type ClaimDecidedEvent = Extract<NotifyEventPayload, { event: 'claim_decided' }>;

/** Why an event writes no notification; logged as `notify.event.dropped`. */
type DropReason =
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
  | 'reported'
  | 'switch_off'
  | 'feed_closed'
  | 'withdrawn'
  | 'unclaimed';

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
  government_ended: boolean;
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

// Step 5's live event: one `notification` per distinct recipient of the rows a batch inserted, in
// that batch's transaction (E-13). A batch that inserted nothing sends nothing.
async function sendNotificationEvents(
  tx: Tx,
  created: ReadonlyArray<{ userId: string }>,
): Promise<void> {
  for (const userId of new Set(created.map((row) => row.userId))) {
    await emitEvent(tx, { u: userId, t: 'notification' });
  }
}

// Steps 4 and 5 for one batch, in the caller's transaction: a row and its debounced push for each
// recipient whose switch is on, and nothing for the others (D-1144). Returns the rows inserted.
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
  const rows: NotificationInsert[] = batch
    .filter((recipient) => noticeWanted(recipient.notification_settings, row.type))
    .map((recipient) => ({ ...row, id: newId(), userId: recipient.user_id }));
  const created = await insertNotificationRows(tx, rows);
  await sendNotificationEvents(tx, created);
  for (const inserted of created) {
    await enqueuePushFor(ctx.enqueue, tx, {
      id: inserted.id,
      userId: inserted.userId,
      type: 'public_declaration',
    });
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
                         and d2.id < d.id and d2.announced_at is not null) as announced_before,
               (${governmentEndedOnSql('j', officeTodaySql(sql`j.timezone`, now))}) is not null
                 as government_ended
        from declarations d
        join users u on u.id = d.user_id
        join offices o on o.id = d.office_id
        join jurisdictions j on j.id = o.jurisdiction_id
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
  if (subject.government_ended) {
    // Nobody can run for the office any more (D-1111).
    drop(ctx, event, 'contest_passed');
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
  ballot_line: string | null;
  government_ended: boolean;
  /** False for an election after the last day of its government (D-1111). */
  stands: boolean;
};

// The election a ballot line selects among those the office will still hold: for a correction that
// names none, to a run whose stored election comes after the last day of its government (D-1111).
async function standingElection(
  db: Db,
  subject: ChangedSubject,
  now: Date,
): Promise<string | null> {
  // index: elections_contest_key; offices_pkey; jurisdictions_pkey
  const elections = await db.execute<UpcomingElection>(
    sql`select e.id, e.kind, e.party, e.election_date::text as "electionDate"
        from elections e
        join offices o on o.id = e.office_id
        join jurisdictions j on j.id = o.jurisdiction_id
        where e.office_id = ${subject.office_id}::uuid and e.retired_at is null
          and e.election_date >= ${officeTodaySql(sql`j.timezone`, now)}
          and ${electionStandsSql('e', 'j')}`,
    'objects',
  );
  return lineElectionId(subject.ballot_line, subject.next_election_id, elections);
}

async function deadlineChanged(
  payload: DeadlineChangedEvent,
  ctx: JobContext,
  now: Date,
): Promise<void> {
  const { event } = payload;
  const [subject] = await ctx.db.execute<ChangedSubject>(
    sql`select d.id, d.user_id, d.office_id, d.election_id, d.ended_at,
               u.status, u.notification_settings, o.next_election_id, d.ballot_line,
               (${governmentEndedOnSql('j', officeTodaySql(sql`j.timezone`, now))}) is not null
                 as government_ended,
               (e.id is null or ${electionStandsSql('e', 'j')}) as stands
        from declarations d
        join users u on u.id = d.user_id
        join offices o on o.id = d.office_id
        join jurisdictions j on j.id = o.jurisdiction_id
        left join elections e
          on e.id = coalesce(${payload.electionId}::uuid, d.election_id, o.next_election_id)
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
  if (subject.status !== 'active') {
    drop(ctx, event, 'recipient_inactive');
    return;
  }
  // An admin correction names no election: the declaration's, else the office's next, else the
  // office itself (D-432).
  let electionId = payload.electionId ?? subject.election_id ?? subject.next_election_id;
  if (!subject.government_ended && !subject.stands) {
    electionId = payload.electionId === null ? await standingElection(ctx.db, subject, now) : null;
  }
  if (subject.government_ended || (!subject.stands && electionId === null)) {
    drop(ctx, event, 'contest_passed');
    return;
  }
  // A bundle's notice can be days old when it is sent, so it says what still holds (D-1115).
  let changes: readonly DeadlineChange[] = payload.changes;
  if (payload.bundleId !== null) {
    const current = await stillChanged(ctx.db, { ...payload, now });
    if ('dropped' in current) {
      drop(ctx, event, current.dropped);
      return;
    }
    changes = current.changes;
  }

  const row: NotificationInsert = {
    id: newId(),
    userId: subject.user_id,
    ...deadlineChangedRow({
      targetType: electionId === null ? 'office' : 'election',
      targetId: electionId ?? subject.office_id,
      officeId: subject.office_id,
      declarationId: subject.id,
      bundleId: payload.bundleId,
      changes,
      utcDate: utcDateOf(now),
    }),
  };
  // One sentence per field in the email, whichever tracks changed it.
  const fields = [...new Set(changes.map((change) => change.field))];
  const settings = subject.notification_settings;
  const inserted = await ctx.db.transaction(async (tx) => {
    const created = await insertNotificationRows(tx, [row]);
    await sendNotificationEvents(tx, created);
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

type EndingSubject = {
  id: string;
  user_id: string;
  office_id: string;
  ended_at: unknown;
  status: string;
  notification_settings: unknown;
  end_known: boolean;
  /** The election of the run is over and no later one will be held. */
  past: boolean;
};

// The government of a runner's office got its first last day (D-1111). Told once per run, with the
// day still on file and stated by an official page, to a run that is neither withdrawn nor past. A
// government that has ended already is told too: the office has gone from the lists.
async function governmentEnds(
  payload: GovernmentEndsEvent,
  ctx: JobContext,
  now: Date,
): Promise<void> {
  const { event } = payload;
  const today = officeTodaySql(sql`j.timezone`, now);
  // index: declarations_pkey; users_pkey; offices_pkey; jurisdictions_pkey; elections_contest_key
  const [subject] = await ctx.db.execute<EndingSubject>(
    sql`select d.id, d.user_id, d.office_id, d.ended_at, u.status, u.notification_settings,
               (${governmentEndSourceSql('j')}) is not null as end_known,
               coalesce(own.election_date < ${today}, false) and not exists (
                 select 1 from elections e
                 where e.office_id = d.office_id and e.retired_at is null
                   and e.election_date >= ${today} and ${electionStandsSql('e', 'j')}) as past
        from declarations d
        join users u on u.id = d.user_id
        join offices o on o.id = d.office_id
        join jurisdictions j on j.id = o.jurisdiction_id
        left join elections own on own.id = d.election_id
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
  if (subject.status !== 'active') {
    drop(ctx, event, 'recipient_inactive');
    return;
  }
  if (!subject.end_known) {
    drop(ctx, event, 'undone');
    return;
  }
  if (subject.past) {
    drop(ctx, event, 'contest_passed');
    return;
  }
  const row = governmentEndsRow({
    declarationId: subject.id,
    officeId: subject.office_id,
    bundleId: payload.bundleId,
  });
  const recipient = {
    userId: subject.user_id,
    notificationSettings: subject.notification_settings,
  };
  const inserted = await writePlanned(
    ctx,
    [{ recipient, row }],
    (notificationId, { notificationSettings }) =>
      resolveNotificationSetting(notificationSettings, 'government_ends', 'email')
        ? { template: 'government_ends', notificationId }
        : null,
  );
  finish(ctx, event, { recipients: 1, inserted });
}

/** One row to write for one recipient. */
type Planned = { recipient: SocialRecipient; row: NotificationRowInput };

/** The email a written row sends, decided from its recipient's settings; null for none. */
type EmailFor = (
  notificationId: string,
  recipient: SocialRecipient,
) => JobPayload<'notify.email'> | null;

const NO_EMAIL: EmailFor = () => null;

// Steps 4 and 5 for the planned rows, a batch per transaction: the rows, and for each inserted
// row its push (never for an admin alert, D-801) and its email. News of offices is written only for
// a recipient whose switch is on (D-1144). Returns the rows inserted.
async function writePlanned(
  ctx: JobContext,
  plans: readonly Planned[],
  emailFor: EmailFor,
): Promise<number> {
  const planned = plans.filter(({ recipient, row }) =>
    noticeWanted(recipient.notificationSettings, row.type),
  );
  let inserted = 0;
  for (let start = 0; start < planned.length; start += NOTIFY_BATCH_SIZE) {
    const batch = planned.slice(start, start + NOTIFY_BATCH_SIZE);
    const byId = new Map(batch.map((plan) => [newId(), plan]));
    inserted += await ctx.db.transaction(async (tx) => {
      const created = await insertNotificationRows(
        tx,
        [...byId].map(([id, plan]) => ({ ...plan.row, id, userId: plan.recipient.userId })),
      );
      await sendNotificationEvents(tx, created);
      for (const notification of created) {
        const plan = byId.get(notification.id);
        if (plan === undefined) {
          continue;
        }
        const { type } = plan.row;
        if (
          type !== 'admin_alert' &&
          resolveNotificationSetting(plan.recipient.notificationSettings, type, 'push')
        ) {
          await enqueuePushFor(ctx.enqueue, tx, {
            id: notification.id,
            userId: notification.userId,
            type,
          });
        }
        const email = emailFor(notification.id, plan.recipient);
        if (email !== null) {
          await ctx.enqueue('notify.email', email, { tx });
        }
      }
      return created.length;
    });
  }
  return inserted;
}

// A recipient's account row, for the notices about their own account.
async function accountOf(
  ctx: JobContext,
  userId: string,
): Promise<{ status: string; notification_settings: unknown } | null> {
  const [user] = await ctx.db.execute<{ status: string; notification_settings: unknown }>(
    sql`select status, notification_settings from users where id = ${userId}::uuid`,
    'objects',
  );
  return user ?? null;
}

async function like(payload: LikeEvent, ctx: JobContext, now: Date): Promise<void> {
  const { event } = payload;
  // index: likes_pkey; posts_pkey
  const [subject] = await ctx.db.execute<{ author_id: string }>(
    sql`select p.author_id from likes l join posts p on p.id = l.post_id
        where l.user_id = ${payload.actorId}::uuid and l.post_id = ${payload.postId}::uuid`,
    'objects',
  );
  if (subject === undefined) {
    drop(ctx, event, 'gone');
    return;
  }
  const recipient = await socialRecipient(ctx.db, {
    actorId: payload.actorId,
    recipientId: subject.author_id,
  });
  if (recipient === null) {
    drop(ctx, event, 'no_recipient');
    return;
  }
  const row = likeRow({
    postId: payload.postId,
    actorId: payload.actorId,
    utcDate: utcDateOf(now),
  });
  const inserted = await writePlanned(ctx, [{ recipient, row }], NO_EMAIL);
  finish(ctx, event, { recipients: 1, inserted });
}

type CommentSubject = {
  post_id: string;
  parent_id: string | null;
  author_id: string;
  status: string;
  post_author: string;
  parent_author: string | null;
};

// A top-level comment tells the post's author; a reply tells the parent's author and not also
// the post's (PC3C-45).
async function commentLive(payload: CommentLiveEvent, ctx: JobContext, now: Date): Promise<void> {
  const { event } = payload;
  // index: comments_pkey; posts_pkey
  const [subject] = await ctx.db.execute<CommentSubject>(
    sql`select c.post_id, c.parent_id, c.author_id, c.status,
               p.author_id as post_author, pc.author_id as parent_author
        from comments c
        join posts p on p.id = c.post_id
        left join comments pc on pc.id = c.parent_id
        where c.id = ${payload.commentId}::uuid`,
    'objects',
  );
  if (subject === undefined) {
    drop(ctx, event, 'gone');
    return;
  }
  if (subject.status !== 'live') {
    drop(ctx, event, 'not_live');
    return;
  }
  const utcDate = utcDateOf(now);
  let recipientId: string;
  let row: NotificationRowInput;
  if (subject.parent_id === null) {
    recipientId = subject.post_author;
    row = commentRow({
      commentId: payload.commentId,
      postId: subject.post_id,
      actorId: subject.author_id,
      utcDate,
    });
  } else {
    if (subject.parent_author === null) {
      drop(ctx, event, 'gone');
      return;
    }
    recipientId = subject.parent_author;
    row = replyRow({
      replyId: payload.commentId,
      postId: subject.post_id,
      parentId: subject.parent_id,
      actorId: subject.author_id,
      utcDate,
    });
  }
  const recipient = await socialRecipient(ctx.db, { actorId: subject.author_id, recipientId });
  if (recipient === null) {
    drop(ctx, event, 'no_recipient');
    return;
  }
  const inserted = await writePlanned(ctx, [{ recipient, row }], NO_EMAIL);
  finish(ctx, event, { recipients: 1, inserted });
}

// The user a follow tells: the followed user, or the owner of a followed person; null when
// the follow is gone or the person has no owner.
async function followed(
  ctx: JobContext,
  payload: FollowEvent,
): Promise<{ recipientId: string } | { dropped: DropReason }> {
  if (payload.targetType === 'user') {
    // index: follows_pkey
    const found = await ctx.db.execute<{ one: number }>(
      sql`select 1 as one from follows
          where follower_id = ${payload.followerId}::uuid and target_type = 'user'
            and target_id = ${payload.targetId}::uuid`,
      'objects',
    );
    return found.length === 0 ? { dropped: 'gone' } : { recipientId: payload.targetId };
  }
  // index: follows_pkey; people_pkey
  const [row] = await ctx.db.execute<{ claimed_by: string | null }>(
    sql`select p.claimed_by from follows f join people p on p.id = f.target_id
        where f.follower_id = ${payload.followerId}::uuid and f.target_type = 'person'
          and f.target_id = ${payload.targetId}::uuid`,
    'objects',
  );
  if (row === undefined) {
    return { dropped: 'gone' };
  }
  return row.claimed_by === null ? { dropped: 'unclaimed' } : { recipientId: row.claimed_by };
}

// A follow of a user tells that user; a follow of a claimed person tells its owner. Both write the
// owner's one `follow` row of the day for the follower, so a user who follows a person and its
// owner on one day gives one row.
async function follow(payload: FollowEvent, ctx: JobContext, now: Date): Promise<void> {
  const { event } = payload;
  const target = await followed(ctx, payload);
  if ('dropped' in target) {
    drop(ctx, event, target.dropped);
    return;
  }
  const recipient = await socialRecipient(ctx.db, {
    actorId: payload.followerId,
    recipientId: target.recipientId,
  });
  if (recipient === null) {
    drop(ctx, event, 'no_recipient');
    return;
  }
  const row = followRow({
    recipientId: target.recipientId,
    actorId: payload.followerId,
    utcDate: utcDateOf(now),
  });
  const inserted = await writePlanned(ctx, [{ recipient, row }], NO_EMAIL);
  finish(ctx, event, { recipients: 1, inserted });
}

// An "I'll help" offer tells the candidate user while the offer stands; E-HELP-01 applied the
// 30-day rule before it sent the event. Grouped by day; no email.
async function helpOffer(payload: HelpOfferEvent, ctx: JobContext, now: Date): Promise<void> {
  const { event } = payload;
  // index: help_offers_pkey
  const [offer] = await ctx.db.execute<{ withdrawn: boolean }>(
    sql`select withdrawn_at is not null as withdrawn from help_offers
        where user_id = ${payload.userId}::uuid
          and candidate_user_id = ${payload.candidateUserId}::uuid`,
    'objects',
  );
  if (offer === undefined) {
    drop(ctx, event, 'gone');
    return;
  }
  if (offer.withdrawn) {
    drop(ctx, event, 'withdrawn');
    return;
  }
  const recipient = await socialRecipient(ctx.db, {
    actorId: payload.userId,
    recipientId: payload.candidateUserId,
  });
  if (recipient === null) {
    drop(ctx, event, 'no_recipient');
    return;
  }
  const row = helpOfferRow({ offererId: payload.userId, utcDate: utcDateOf(now) });
  const inserted = await writePlanned(ctx, [{ recipient, row }], NO_EMAIL);
  finish(ctx, event, { recipients: 1, inserted });
}

type ClaimSubject = { user_id: string; person_id: string; status: string };

function isDecision(status: string): status is 'approved' | 'rejected' | 'revoked' {
  return status === 'approved' || status === 'rejected' || status === 'revoked';
}

// A decided claim tells its claimant how it was decided: one row per claim and decision, pushed
// singly, never emailed.
async function claimDecided(payload: ClaimDecidedEvent, ctx: JobContext): Promise<void> {
  const { event } = payload;
  // index: claims_pkey
  const [claim] = await ctx.db.execute<ClaimSubject>(
    sql`select user_id, person_id, status from claims where id = ${payload.claimId}::uuid`,
    'objects',
  );
  if (claim === undefined) {
    drop(ctx, event, 'gone');
    return;
  }
  const { status } = claim;
  if (!isDecision(status)) {
    drop(ctx, event, 'undecided');
    return;
  }
  const claimant = await accountOf(ctx, claim.user_id);
  if (claimant?.status !== 'active') {
    drop(ctx, event, 'recipient_inactive');
    return;
  }
  const row = claimDecisionRow({
    claimId: payload.claimId,
    personId: claim.person_id,
    decision: status,
  });
  const recipient = { userId: claim.user_id, notificationSettings: claimant.notification_settings };
  const inserted = await writePlanned(ctx, [{ recipient, row }], NO_EMAIL);
  finish(ctx, event, { recipients: 1, inserted });
}

type RepostSubject = {
  author_id: string;
  repost_of: string | null;
  status: string;
  original_status: string | null;
  original_author: string | null;
};

// A live repost tells the original's author, in one grouped entry per original and day.
async function repost(payload: RepostEvent, ctx: JobContext, now: Date): Promise<void> {
  const { event } = payload;
  // index: posts_pkey (twice)
  const [subject] = await ctx.db.execute<RepostSubject>(
    sql`select r.author_id, r.repost_of, r.status,
               o.status as original_status, o.author_id as original_author
        from posts r left join posts o on o.id = r.repost_of
        where r.id = ${payload.repostId}::uuid`,
    'objects',
  );
  if (subject === undefined || subject.repost_of === null || subject.original_author === null) {
    drop(ctx, event, 'gone');
    return;
  }
  if (subject.status !== 'live' || subject.original_status !== 'live') {
    drop(ctx, event, 'not_live');
    return;
  }
  const recipient = await socialRecipient(ctx.db, {
    actorId: subject.author_id,
    recipientId: subject.original_author,
  });
  if (recipient === null) {
    drop(ctx, event, 'no_recipient');
    return;
  }
  const row = repostRow({
    originalId: subject.repost_of,
    repostId: payload.repostId,
    actorId: subject.author_id,
    utcDate: utcDateOf(now),
  });
  const inserted = await writePlanned(ctx, [{ recipient, row }], NO_EMAIL);
  finish(ctx, event, { recipients: 1, inserted });
}

// A post that went live tells the users it tags (and the owners of the people it tags) who admit
// the author's tags.
async function postLive(payload: PostLiveEvent, ctx: JobContext): Promise<void> {
  const { event } = payload;
  const [post] = await ctx.db.execute<{ author_id: string; status: string }>(
    sql`select author_id, status from posts where id = ${payload.postId}::uuid`,
    'objects',
  );
  if (post === undefined) {
    drop(ctx, event, 'gone');
    return;
  }
  if (post.status !== 'live') {
    drop(ctx, event, 'not_live');
    return;
  }
  const recipients = await tagRecipients(ctx.db, {
    postId: payload.postId,
    authorId: post.author_id,
  });
  const row = tagRow({ postId: payload.postId, authorId: post.author_id });
  const inserted = await writePlanned(
    ctx,
    recipients.map((recipient) => ({ recipient, row })),
    NO_EMAIL,
  );
  finish(ctx, event, { recipients: recipients.length, inserted });
}

async function reportDecided(payload: ReportDecidedEvent, ctx: JobContext): Promise<void> {
  const { event } = payload;
  const [report] = await ctx.db.execute<{ reporter_id: string | null; status: string }>(
    sql`select reporter_id, status from reports where id = ${payload.reportId}::uuid`,
    'objects',
  );
  if (report === undefined) {
    drop(ctx, event, 'gone');
    return;
  }
  if (report.status !== 'actioned' && report.status !== 'dismissed') {
    drop(ctx, event, 'undecided');
    return;
  }
  if (report.reporter_id === null) {
    drop(ctx, event, 'no_reporter');
    return;
  }
  const reporter = await accountOf(ctx, report.reporter_id);
  if (reporter?.status !== 'active') {
    drop(ctx, event, 'recipient_inactive');
    return;
  }
  const row = reportOutcomeRow({ reportId: payload.reportId, outcome: report.status });
  const recipient = {
    userId: report.reporter_id,
    notificationSettings: reporter.notification_settings,
  };
  const inserted = await writePlanned(ctx, [{ recipient, row }], NO_EMAIL);
  finish(ctx, event, { recipients: 1, inserted });
}

// Step 1 of an account notice: whether its subject still holds the state the notice tells of.
async function noticeHolds(
  ctx: JobContext,
  payload: AccountNoticeEvent,
): Promise<DropReason | null> {
  const { kind, userId, subjectType, subjectId } = payload;
  const exists = async (query: ReturnType<typeof sql>): Promise<boolean> =>
    (await ctx.db.execute<{ one: number }>(query, 'objects')).length > 0;
  switch (kind) {
    case 'suspended':
      return (await exists(
        sql`select 1 as one from users where id = ${userId}::uuid and status = 'suspended'`,
      ))
        ? null
        : 'not_suspended';
    case 'restored':
      return (await exists(
        sql`select 1 as one from users where id = ${userId}::uuid and status = 'active'`,
      ))
        ? null
        : 'not_active';
    case 'content_removed': {
      let query: ReturnType<typeof sql> | null = null;
      if (subjectType === 'post') {
        query = sql`select 1 as one from posts where id = ${subjectId}::uuid
                      and status = 'removed' and author_id = ${userId}::uuid`;
      } else if (subjectType === 'comment') {
        query = sql`select 1 as one from comments where id = ${subjectId}::uuid
                      and status = 'removed' and author_id = ${userId}::uuid`;
      } else if (subjectType === 'declaration') {
        query = sql`select 1 as one from declarations where id = ${subjectId}::uuid
                      and hidden_at is not null and user_id = ${userId}::uuid`;
      }
      return query !== null && (await exists(query)) ? null : 'not_removed';
    }
    case 'post_failed':
      return subjectType === 'post' &&
        (await exists(
          sql`select 1 as one from posts where id = ${subjectId}::uuid
                and status = 'failed' and author_id = ${userId}::uuid`,
        ))
        ? null
        : 'not_failed';
    case 'profile_reset':
      return (await exists(sql`select 1 as one from users where id = ${userId}::uuid`))
        ? null
        : 'gone';
    case 'export_ready':
    case 'links_approved':
    case 'links_rejected':
      // Handled before this check.
      return 'gone';
    default:
      return assertNever(kind);
  }
}

// The moderation notices. A suspension is written to its suspended recipient; every other
// notice needs an active one (step 3). Only suspensions and restorations are emailed.
async function accountNoticeOfModeration(
  payload: AccountNoticeEvent,
  ctx: JobContext,
  now: Date,
): Promise<void> {
  const { event, kind } = payload;
  const reason = await noticeHolds(ctx, payload);
  if (reason !== null) {
    drop(ctx, event, reason);
    return;
  }
  const account = await accountOf(ctx, payload.userId);
  const wanted = kind === 'suspended' ? 'suspended' : 'active';
  if (account?.status !== wanted) {
    drop(ctx, event, 'recipient_inactive');
    return;
  }
  const row = accountNoticeRow({
    recipientId: payload.userId,
    kind,
    subjectType: payload.subjectType,
    subjectId: payload.subjectId,
    utcDate: utcDateOf(now),
  });
  const emailed = kind === 'suspended' || kind === 'restored';
  const inserted = await writePlanned(
    ctx,
    [
      {
        recipient: { userId: payload.userId, notificationSettings: account.notification_settings },
        row,
      },
    ],
    (notificationId, recipient) =>
      emailed &&
      resolveNotificationSetting(recipient.notificationSettings, 'account_notice', 'email')
        ? { template: 'account_notice', notificationId }
        : null,
  );
  finish(ctx, event, { recipients: 1, inserted });
}

// The admin's decision on a claimed person's links (E-ADM-49) tells the person's owner, whoever
// the event names: the person is the subject, and its `claimed_by` user the recipient (04 section
// 4.2). Dated per person; pushed singly, never emailed.
async function linksNotice(
  payload: AccountNoticeEvent,
  kind: 'links_approved' | 'links_rejected',
  ctx: JobContext,
  now: Date,
): Promise<void> {
  const { event } = payload;
  if (payload.subjectType !== 'person') {
    drop(ctx, event, 'gone');
    return;
  }
  // index: people_pkey
  const [person] = await ctx.db.execute<{ id: string; claimed_by: string | null }>(
    sql`select id, claimed_by from people where id = ${payload.subjectId}::uuid`,
    'objects',
  );
  if (person === undefined) {
    drop(ctx, event, 'gone');
    return;
  }
  if (person.claimed_by === null) {
    drop(ctx, event, 'unclaimed');
    return;
  }
  const owner = await accountOf(ctx, person.claimed_by);
  if (owner?.status !== 'active') {
    drop(ctx, event, 'recipient_inactive');
    return;
  }
  const row = accountNoticeRow({
    recipientId: person.claimed_by,
    kind,
    subjectType: 'person',
    subjectId: person.id,
    utcDate: utcDateOf(now),
  });
  const recipient = {
    userId: person.claimed_by,
    notificationSettings: owner.notification_settings,
  };
  const inserted = await writePlanned(ctx, [{ recipient, row }], NO_EMAIL);
  finish(ctx, event, { recipients: 1, inserted });
}

async function accountNotice(
  payload: AccountNoticeEvent,
  ctx: JobContext,
  now: Date,
): Promise<void> {
  const { event, kind } = payload;
  if (kind === 'links_approved' || kind === 'links_rejected') {
    return linksNotice(payload, kind, ctx, now);
  }
  if (kind !== 'export_ready') {
    return accountNoticeOfModeration(payload, ctx, now);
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
  const recipient = await accountOf(ctx, payload.userId);
  if (recipient?.status !== 'active') {
    drop(ctx, event, 'recipient_inactive');
    return;
  }

  const row = accountNoticeRow({
    recipientId: payload.userId,
    kind,
    subjectType: 'export',
    subjectId: subject.id,
    utcDate: utcDateOf(now),
  });
  // No email: only suspensions and restorations are emailed.
  const inserted = await writePlanned(
    ctx,
    [
      {
        recipient: {
          userId: payload.userId,
          notificationSettings: recipient.notification_settings,
        },
        row,
      },
    ],
    NO_EMAIL,
  );
  finish(ctx, event, { recipients: 1, inserted });
}

// A removal request due within this many milliseconds gets the `2h` reminder, else the `12h` one.
const REMOVAL_DUE_SHORT_MS = 2 * 60 * 60 * 1000; // J-reports.sla step 2

type AlertSubject = { due_at: string | Date | null; open: boolean; unreported: boolean };

// Step 1 of an admin alert: the subject row, or null when it is gone. A record report, whose rows
// the dispute clock owns, is not read (D-976).
async function alertSubject(
  ctx: JobContext,
  payload: AdminAlertEvent,
): Promise<AlertSubject | null> {
  const id = payload.subjectId;
  const read = async (query: ReturnType<typeof sql>): Promise<AlertSubject | null> => {
    const [row] = await ctx.db.execute<AlertSubject>(query, 'objects');
    return row ?? null;
  };
  switch (payload.subjectType) {
    case 'report':
      return read(sql`select null as due_at, status = 'open' as open, false as unreported
                      from reports where id = ${id}::uuid`);
    case 'removal_request':
      return read(sql`select due_at, status = 'open' as open, false as unreported
                      from removal_requests where id = ${id}::uuid`);
    case 'post':
      return read(sql`select null as due_at, true as open, false as unreported
                      from posts where id = ${id}::uuid`);
    case 'comment':
      return read(sql`select null as due_at, true as open, false as unreported
                      from comments where id = ${id}::uuid`);
    case 'legal_hold':
      return read(sql`select null as due_at, true as open, reported_at is null as unreported
                      from legal_holds where id = ${id}::uuid`);
    case 'record_report':
      return { due_at: null, open: true, unreported: true };
    default:
      return assertNever(payload.subjectType);
  }
}

// An alert to every active admin, written for its dedupe and its record and delivered by email
// only: no push, and the recipients' settings are ignored (D-801). The removal clocks alert only
// while the request is open, the CyberTipline task only while the hold is unreported.
async function adminAlert(payload: AdminAlertEvent, ctx: JobContext, now: Date): Promise<void> {
  const { event, kind } = payload;
  const subject = await alertSubject(ctx, payload);
  const clocked = kind === 'removal_due' || kind === 'removal_overdue';
  if (
    subject === null ||
    (clocked && !subject.open) ||
    (kind === 'cybertip_task' && !subject.unreported)
  ) {
    drop(ctx, event, 'gone');
    return;
  }
  let window: '12h' | '2h' | null = null;
  if (kind === 'removal_due') {
    if (subject.due_at === null) {
      drop(ctx, event, 'gone');
      return;
    }
    const dueAt = new Date(subject.due_at).getTime();
    window = dueAt - now.getTime() <= REMOVAL_DUE_SHORT_MS ? '2h' : '12h';
  }
  const row = adminAlertRow({
    kind,
    subjectType: payload.subjectType,
    subjectId: payload.subjectId,
    utcDate: utcDateOf(now),
    window,
  });
  const admins = await adminRecipients(ctx.db);
  const inserted = await writePlanned(
    ctx,
    admins.map((recipient) => ({ recipient, row })),
    (notificationId) => ({ template: 'admin_alert', notificationId }),
  );
  finish(ctx, event, { recipients: admins.length, inserted });
}

// The settings of each recipient, read when its rows are written.
async function recipientsOf(
  ctx: JobContext,
  userIds: readonly string[],
): Promise<SocialRecipient[]> {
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

// A new candidacy: `claim_prompt` to the declarers the prompt is for, `new_filing` to the office's
// followers and the other declarers. No actor, no email; pushes per the
// recipient's settings, `new_filing` debounced 60 seconds per user (PC04-27).
async function newCandidacy(payload: NewCandidacyEvent, ctx: JobContext): Promise<void> {
  const { event } = payload;
  const read = await readNewCandidacy(
    ctx.db,
    { candidacyId: payload.candidacyId, now: ctx.now() },
    ctx.flags,
  );
  if ('dropped' in read) {
    drop(ctx, event, read.dropped);
    return;
  }
  const { fanout } = read;
  const ids = {
    candidacyId: fanout.candidacyId,
    officeId: fanout.officeId,
    personId: fanout.personId,
  };
  const totals: Counts = { recipients: 0, inserted: 0 };
  const lists = [
    { userIds: fanout.claimPrompt, row: claimPromptRow(ids) },
    { userIds: fanout.newFiling, row: newFilingRow(ids) },
  ];
  for (const list of lists) {
    for (let start = 0; start < list.userIds.length; start += NOTIFY_BATCH_SIZE) {
      const recipients = await recipientsOf(
        ctx,
        list.userIds.slice(start, start + NOTIFY_BATCH_SIZE),
      );
      const planned = recipients.map((recipient) => ({ recipient, row: list.row }));
      totals.recipients += planned.length;
      totals.inserted += await writePlanned(ctx, planned, NO_EMAIL);
      await ctx.touch();
      if (ctx.signal.aborted) {
        throw new RetryableJobError('shutdown');
      }
    }
  }
  finish(ctx, event, totals);
}

// The office's followers and the users with an open declaration on it, active, once each; one batch
// keyset by user id. A bookmark is not a follow.
async function registrationBatch(
  ctx: JobContext,
  officeId: string,
  after: string,
): Promise<SocialRecipient[]> {
  // index: follows_target; declarations_office
  const rows = await ctx.db.execute<Recipient>(
    sql`select r.user_id, u.notification_settings
        from (
          select f.follower_id as user_id from follows f
          where f.target_type = 'office' and f.target_id = ${officeId}::uuid
          union
          select d.user_id from declarations d
          where d.office_id = ${officeId}::uuid and d.ended_at is null
        ) r
        join users u on u.id = r.user_id and u.status = 'active'
        where r.user_id > ${after}::uuid
        order by r.user_id
        limit ${NOTIFY_BATCH_SIZE}`,
    'objects',
  );
  return rows.map((row) => ({
    userId: row.user_id,
    notificationSettings: row.notification_settings,
  }));
}

// Between batches: the heartbeat, and a retry when the worker is shutting down.
async function heartbeat(ctx: JobContext): Promise<void> {
  await ctx.touch();
  if (ctx.signal.aborted) {
    throw new RetryableJobError('shutdown');
  }
}

// A candidacy that is only registered (D-945): `new_registration` to the office's followers and its
// declarers, as `new_filing` tells them but with no "Is this you?" prompt. A candidacy that filed
// before the job ran is told as `new_filing`; a withdrawn, disqualified or reported one is told
// nothing. Pushes debounced 60 seconds per user, no email.
async function newRegistration(payload: NewRegistrationEvent, ctx: JobContext): Promise<void> {
  const { event } = payload;
  const found = await readFilingSubject(
    ctx.db,
    { candidacyId: payload.candidacyId, now: ctx.now() },
    event,
  );
  if ('dropped' in found) {
    drop(ctx, event, found.dropped);
    return;
  }
  const { subject } = found;
  const row = newRegistrationRow({
    candidacyId: subject.id,
    officeId: subject.office_id,
    personId: subject.person_id,
  });
  const totals: Counts = { recipients: 0, inserted: 0 };
  let after = FIRST_USER_ID;
  for (;;) {
    const batch = await registrationBatch(ctx, subject.office_id, after);
    totals.recipients += batch.length;
    totals.inserted += await writePlanned(
      ctx,
      batch.map((recipient) => ({ recipient, row })),
      NO_EMAIL,
    );
    await heartbeat(ctx);
    const last = batch.at(-1);
    if (batch.length < NOTIFY_BATCH_SIZE || last === undefined) {
      break;
    }
    after = last.userId;
  }
  finish(ctx, event, totals);
}

// A holder's recorded votes in one records load (D-945 item 4, D-948): one `new_vote` row per
// follower and office, carrying the count, the follower's matching issues and the headline vote.
// Sent only while `records_on` is on; each follower batch is written in its own transaction, with its
// pushes debounced 15 minutes per user. No email.
async function newVotes(payload: NewVotesEvent, ctx: JobContext): Promise<void> {
  const { event } = payload;
  if (!(await ctx.flags.isOn('records_on'))) {
    drop(ctx, event, 'switch_off');
    return;
  }
  const offices = await readVoteOffices(ctx.db, payload);
  const totals: Counts = { recipients: 0, inserted: 0 };
  for (const office of offices) {
    let after = FIRST_USER_ID;
    for (;;) {
      const batch = await voteFollowerBatch(ctx.db, office.officeId, after);
      const planned = batch.flatMap((follower): Planned[] => {
        const plan = planVote(office, follower.issueIds);
        if (plan === null) {
          return [];
        }
        const row = newVoteRow({ officeId: office.officeId, bundleId: payload.bundleId, ...plan });
        return [{ recipient: follower, row }];
      });
      totals.recipients += planned.length;
      totals.inserted += await writePlanned(ctx, planned, NO_EMAIL);
      await heartbeat(ctx);
      const last = batch.at(-1);
      if (batch.length < NOTIFY_BATCH_SIZE || last === undefined) {
        break;
      }
      after = last.userId;
    }
  }
  finish(ctx, event, totals);
}

// New money in one scope (D-948): one `new_money` row per follower, office and person whose covered
// cycle total the load changed. Sent only while `funding_on` is on; a scope with no loaded cycle
// admits no person (fundingShown). Batches and pushes as `new_votes`; no email.
async function newMoney(payload: NewMoneyEvent, ctx: JobContext): Promise<void> {
  const { event } = payload;
  if (!(await ctx.flags.isOn('funding_on'))) {
    drop(ctx, event, 'switch_off');
    return;
  }
  const offices = await readMoneyOffices(ctx.db, { ...payload, now: ctx.now() });
  const totals: Counts = { recipients: 0, inserted: 0 };
  for (const office of offices) {
    const row = newMoneyRow({ ...office, bundleId: payload.bundleId, scope: payload.scope });
    let after = FIRST_USER_ID;
    for (;;) {
      const batch = await moneyFollowerBatch(ctx.db, office.officeId, after);
      totals.recipients += batch.length;
      totals.inserted += await writePlanned(
        ctx,
        batch.map((recipient) => ({ recipient, row })),
        NO_EMAIL,
      );
      await heartbeat(ctx);
      const last = batch.at(-1);
      if (batch.length < NOTIFY_BATCH_SIZE || last === undefined) {
        break;
      }
      after = last.userId;
    }
  }
  finish(ctx, event, totals);
}

// The certified results and the new holders of a full load: a row per follower, office and election
// day, or office and new holder, the newest first. Someone who follows more offices with news than
// NEWS_PER_PERSON_MAX gets one row of the type, which says how many. A follower is read when their
// row is written, so one who has unfollowed gets none. Pushes debounced 15 minutes per user and
// type; no email.
async function officeNews(payload: OfficeNewsEvent, ctx: JobContext, now: Date): Promise<void> {
  const { bundleId, event } = payload;
  if ((await editionBefore(ctx.db, bundleId)) === null) {
    drop(ctx, event, 'first_load');
    return;
  }
  const totals: Counts = { recipients: 0, inserted: 0 };
  await tellFollowers(resultNews(bundleId, await readCertifiedResults(ctx.db, { bundleId, now })), {
    bundleId,
    ctx,
    totals,
  });
  await tellFollowers(holderNews(bundleId, await readNewHolders(ctx.db, { bundleId, now })), {
    bundleId,
    ctx,
    totals,
  });
  finish(ctx, event, totals);
}

// Writes the news of one type to the followers of its offices, a batch of people at a time, so that
// each is told of all their offices at once and a count says the true number.
async function tellFollowers(
  { type, items }: OfficeNews,
  { bundleId, ctx, totals }: { bundleId: string; ctx: JobContext; totals: Counts },
): Promise<void> {
  const places = groupBy(
    items.map((item, place) => ({ item, place })),
    ({ item }) => item.officeId,
  );
  const officeIds = [...places.keys()];
  let counted = 0;
  let leftOut = 0;
  let after = FIRST_USER_ID;
  while (officeIds.length > 0) {
    const batch = await newsFollowerBatch(ctx.db, officeIds, after);
    const told = await readTold(ctx.db, {
      type,
      bundleId,
      userIds: batch.map((follower) => follower.userId),
    });
    const planned = batch.flatMap((recipient) => {
      const mine = recipient.officeIds
        .flatMap((id) => places.get(id) ?? [])
        .sort((a, b) => a.place - b.place)
        .map(({ item }) => item);
      const news = rowsFor(mine, told.get(recipient.userId));
      if (noticeWanted(recipient.notificationSettings, type)) {
        counted += news.counted;
        leftOut += news.leftOut;
      }
      return news.rows.map((row) => ({ recipient, row }));
    });
    totals.recipients += batch.length;
    totals.inserted += await writePlanned(ctx, planned, NO_EMAIL);
    await heartbeat(ctx);
    const last = batch.at(-1);
    if (batch.length < NOTIFY_BATCH_SIZE || last === undefined) {
      break;
    }
    after = last.userId;
  }
  // The offices told of only as a number, and those a person was not told of.
  if (counted + leftOut > 0) {
    ctx.log.info('notify.event.capped', { notifyEvent: 'office_news', type, counted, leftOut });
  }
}

// Whether an event tells of a post, or of what was done with one. Each has its line, so that a new
// one is decided on before it is sent.
const TELLS_OF_A_POST: Record<Exclude<NotifyEventPayload['event'], 'account_notice'>, boolean> = {
  like: true,
  comment_live: true,
  repost: true,
  post_live: true,
  follow: false,
  help_offer: false,
  new_candidacy: false,
  new_registration: false,
  public_declaration: false,
  deadline_changed: false,
  claim_decided: false,
  report_decided: false,
  admin_alert: false,
  new_votes: false,
  new_money: false,
  government_ends: false,
  office_news: false,
};

// The same of the notices about an account. A removal is told whatever was removed.
const NOTICE_TELLS_OF_A_POST: Record<AccountNoticeKind, boolean> = {
  post_failed: true,
  suspended: false,
  restored: false,
  content_removed: false,
  export_ready: false,
  profile_reset: false,
  links_approved: false,
  links_rejected: false,
};

/** Whether the event is told only while the feed is part of the app. */
function isOfTheFeed(payload: NotifyEventPayload): boolean {
  return payload.event === 'account_notice'
    ? NOTICE_TELLS_OF_A_POST[payload.kind]
    : TELLS_OF_A_POST[payload.event];
}

/**
 * J-notify.event: turns one domain event into notification rows, with the push of each inserted
 * row and its email where the type has one, in the transaction that writes the row. Social rows
 * are written under the block rule. A retry
 * re-reads and inserts nothing twice (`notifications_one_dedupe`). Logs counts and enum values
 * only: no id but the job's own, no handle and no office.
 */
export const notifyEvent: JobDefinition<'notify.event'> = {
  name: 'notify.event',
  queue: QUEUE_OPTIONS['notify.event'].queue,
  work: QUEUE_OPTIONS['notify.event'].work,
  async handle(payload, ctx) {
    const now = ctx.now();
    if ('bundleId' in payload && !(await bundleAllows(ctx, payload, now))) {
      return;
    }
    if (isOfTheFeed(payload) && !feedOpen()) {
      drop(ctx, payload.event, 'feed_closed');
      return;
    }
    switch (payload.event) {
      case 'public_declaration':
        return publicDeclaration(payload, ctx, now);
      case 'deadline_changed':
        return deadlineChanged(payload, ctx, now);
      case 'government_ends':
        return governmentEnds(payload, ctx, now);
      case 'account_notice':
        return accountNotice(payload, ctx, now);
      case 'admin_alert':
        return adminAlert(payload, ctx, now);
      case 'like':
        return like(payload, ctx, now);
      case 'comment_live':
        return commentLive(payload, ctx, now);
      case 'follow':
        return follow(payload, ctx, now);
      case 'post_live':
        return postLive(payload, ctx);
      case 'report_decided':
        return reportDecided(payload, ctx);
      case 'new_candidacy':
        return newCandidacy(payload, ctx);
      case 'new_registration':
        return newRegistration(payload, ctx);
      case 'new_votes':
        return newVotes(payload, ctx);
      case 'new_money':
        return newMoney(payload, ctx);
      case 'office_news':
        return officeNews(payload, ctx, now);
      case 'repost':
        return repost(payload, ctx, now);
      case 'help_offer':
        return helpOffer(payload, ctx, now);
      case 'claim_decided':
        return claimDecided(payload, ctx);
      default:
        return assertNever(payload);
    }
  },
};
