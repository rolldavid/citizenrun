// What each notification row stores in `actor_id`, `target`, `group_key` and
// `dedupe_key` (D-432): the worker writes rows only through these builders, and the API reads
// targets only through these schemas. Target keys are snake_case ids and small scalars, never text.
import {
  AccountNoticeKindSchema,
  AdminAlertKindSchema,
  CandidacyNewsSchema,
  DeadlineChangeSchema,
} from '@citizenrun/shared';
import type {
  AccountNoticeKind,
  AdminAlertKind,
  CandidacyNews,
  DeadlineChange,
} from '@citizenrun/shared';
import { z } from 'zod';

/** The days before a filing deadline at which J-notify.deadlines reminds. */
export const REMINDER_THRESHOLDS = [30, 14, 7, 3, 1] as const;
export type ReminderThreshold = (typeof REMINDER_THRESHOLDS)[number];

const MAX_REMINDER_DAYS = 30;
// The changes one `deadline_changed` event carries (NotifyEventSchema).
const MAX_CHANGES = 20;

const Id = z.uuid();
const IsoDate = z.iso.date();
const LocalTime = z.string().regex(/^\d{2}:\d{2}$/);
// A changed value: a date, an `HH:MM` time, an integer, or null for text fields and unknown values.
const ChangeValue = z.union([IsoDate, LocalTime, z.number().int()]).nullable();
const ReminderThresholdSchema = z.union(REMINDER_THRESHOLDS.map((value) => z.literal(value)));

export const PublicDeclarationTargetSchema = z
  .object({ type: z.literal('declaration'), id: Id, office_id: Id })
  .strict();
export type PublicDeclarationTarget = z.infer<typeof PublicDeclarationTargetSchema>;

export const DeadlineReminderTargetSchema = z
  .object({
    type: z.literal('election'),
    id: Id,
    office_id: Id,
    // Null for a followed office.
    declaration_id: Id.nullable(),
    days: z.number().int().min(0).max(MAX_REMINDER_DAYS),
    threshold: ReminderThresholdSchema,
    closes_on: IsoDate,
    closes_time: LocalTime.nullable(),
    // Only on the one reminder of a day its sources differ on: `closes_on` is the first of their days.
    unsettled: z.literal(true).optional(),
  })
  .strict();
export type DeadlineReminderTarget = z.infer<typeof DeadlineReminderTargetSchema>;

export const DeadlineChangedTargetSchema = z
  .object({
    // `office` only when the office has no election to name.
    type: z.enum(['election', 'office']),
    id: Id,
    office_id: Id,
    declaration_id: Id,
    // Null for an admin correction, which has no bundle.
    bundle_id: Id.nullable(),
    fields: z.array(DeadlineChangeSchema.shape.field).min(1).max(MAX_CHANGES),
    old: z.array(ChangeValue).min(1).max(MAX_CHANGES),
    new: z.array(ChangeValue).min(1).max(MAX_CHANGES),
  })
  .strict()
  .refine(
    (target) =>
      target.old.length === target.fields.length && target.new.length === target.fields.length,
    { message: 'fields, old and new have one element per change' },
  );
export type DeadlineChangedTarget = z.infer<typeof DeadlineChangedTargetSchema>;

/** A run whose government got its first last day; the day and its source are read when it is shown. */
export const GovernmentEndsTargetSchema = z
  .object({ type: z.literal('declaration'), id: Id, office_id: Id, bundle_id: Id })
  .strict();
export type GovernmentEndsTarget = z.infer<typeof GovernmentEndsTargetSchema>;

export const AccountNoticeSubjectTypeSchema = z.enum([
  'user',
  'post',
  'comment',
  'declaration',
  'export',
  'person',
  'room',
]);
export type AccountNoticeSubjectType = z.infer<typeof AccountNoticeSubjectTypeSchema>;

export const AccountNoticeTargetSchema = z
  .object({
    type: z.literal('user'),
    id: Id,
    notice: AccountNoticeKindSchema,
    subject_type: AccountNoticeSubjectTypeSchema,
    subject_id: Id,
  })
  .strict();
export type AccountNoticeTarget = z.infer<typeof AccountNoticeTargetSchema>;

export const AdminAlertSubjectTypeSchema = z.enum([
  'report',
  'removal_request',
  'post',
  'comment',
  'legal_hold',
  'record_report',
]);
export type AdminAlertSubjectType = z.infer<typeof AdminAlertSubjectTypeSchema>;

export const AdminAlertTargetSchema = z
  .object({
    type: z.literal('queue'),
    id: Id,
    alert: AdminAlertKindSchema,
    subject_type: AdminAlertSubjectTypeSchema,
  })
  .strict();
export type AdminAlertTarget = z.infer<typeof AdminAlertTargetSchema>;

/** A like's or a tag's post (03c section 4.4). */
export const PostTargetSchema = z.object({ type: z.literal('post'), id: Id }).strict();
export type PostTarget = z.infer<typeof PostTargetSchema>;

/** A repost's original and the repost. */
export const RepostTargetSchema = z
  .object({ type: z.literal('post'), id: Id, repost_id: Id })
  .strict();
export type RepostTarget = z.infer<typeof RepostTargetSchema>;

/** A top-level comment and its post. */
export const CommentTargetSchema = z
  .object({ type: z.literal('comment'), id: Id, post_id: Id })
  .strict();
export type CommentTarget = z.infer<typeof CommentTargetSchema>;

/** A reply, its post and the comment it answers. */
export const ReplyTargetSchema = z
  .object({ type: z.literal('comment'), id: Id, post_id: Id, parent_id: Id })
  .strict();
export type ReplyTarget = z.infer<typeof ReplyTargetSchema>;

/** The followed user, who is the recipient. */
export const FollowTargetSchema = z.object({ type: z.literal('user'), id: Id }).strict();
export type FollowTarget = z.infer<typeof FollowTargetSchema>;

/** The offerer of an "I'll help" offer, to the candidate user. */
export const HelpOfferTargetSchema = z.object({ type: z.literal('user'), id: Id }).strict();
export type HelpOfferTarget = z.infer<typeof HelpOfferTargetSchema>;

/** A decided claim, its person and the decision. */
export const ClaimDecisionTargetSchema = z
  .object({
    type: z.literal('claim'),
    id: Id,
    person_id: Id,
    decision: z.enum(['approved', 'rejected', 'revoked']),
  })
  .strict();
export type ClaimDecisionTarget = z.infer<typeof ClaimDecisionTargetSchema>;

/** A decided report and its outcome. */
export const ReportOutcomeTargetSchema = z
  .object({ type: z.literal('report'), id: Id, outcome: z.enum(['actioned', 'dismissed']) })
  .strict();
export type ReportOutcomeTarget = z.infer<typeof ReportOutcomeTargetSchema>;

/** A new candidacy on a followed or declared office. */
export const NewFilingTargetSchema = z
  .object({ type: z.literal('office'), id: Id, candidacy_id: Id, person_id: Id })
  .strict();
export type NewFilingTarget = z.infer<typeof NewFilingTargetSchema>;

/** The "Is this you?" prompt about a filed person. */
export const ClaimPromptTargetSchema = z
  .object({ type: z.literal('person'), id: Id, office_id: Id, candidacy_id: Id })
  .strict();
export type ClaimPromptTarget = z.infer<typeof ClaimPromptTargetSchema>;

/** A candidacy that is only registered, on a followed or declared office (D-945). */
export const NewRegistrationTargetSchema = z
  .object({ type: z.literal('candidacy'), id: Id, office_id: Id, person_id: Id })
  .strict();
export type NewRegistrationTarget = z.infer<typeof NewRegistrationTargetSchema>;

// An issue id of the reference list (T-issues).
const IssueId = z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/);
// The roll calls one records load lists for one body (J-records.load step 7).
const MAX_ROLL_CALLS = 500;
// The issues of the reference list.
const MAX_ISSUES = 19;

/** A holder's recorded votes in one records bundle, on a followed office (D-948). */
export const NewVoteTargetSchema = z
  .object({
    type: z.literal('office'),
    id: Id,
    person_id: Id,
    vote_date: IsoDate,
    roll_call_count: z.number().int().min(1).max(MAX_ROLL_CALLS),
    issue_ids: z.array(IssueId).max(MAX_ISSUES),
    headline_roll_call_id: Id,
  })
  .strict();
export type NewVoteTarget = z.infer<typeof NewVoteTargetSchema>;

/** A holder's or filed candidate's new cycle total in one money bundle, on a followed office (D-948). */
export const NewMoneyTargetSchema = z
  .object({
    type: z.literal('office'),
    id: Id,
    person_id: Id,
    scope: z.string().regex(/^(federal|[A-Z]{2})$/),
    cycle: z.number().int().min(1976).max(2100),
  })
  .strict();
export type NewMoneyTarget = z.infer<typeof NewMoneyTargetSchema>;

const MAX_SUMMARY_KEYS = 1000;
const NewsKey = z.string().regex(/^[0-9a-f-]{36}(:[0-9a-f-]{10,36}){1,2}$/);

/**
 * Of a row that stands for the news of many followed offices of one load: how many offices, and what
 * was told of each, as `<office>:<election day>` or `<office>:<person>:<first day>`, so that none is
 * told again. The office of the target is the newest of them.
 */
export const NewsSummarySchema = z
  .object({
    office_count: z.number().int().min(2),
    keys: z.array(NewsKey).min(2).max(MAX_SUMMARY_KEYS),
  })
  .strict();
export type NewsSummary = z.infer<typeof NewsSummarySchema>;

/** That the results of one election day of a followed office are certified; `bundle_id` is the load it came with. */
export const ResultCertifiedTargetSchema = z
  .object({
    type: z.literal('office'),
    id: Id,
    election_date: IsoDate,
    bundle_id: Id,
    summary: NewsSummarySchema.optional(),
  })
  .strict();
export type ResultCertifiedTarget = z.infer<typeof ResultCertifiedTargetSchema>;

// A body elected at large has a few dozen seats at most.
const MAX_MORE_HOLDERS = 1000;

/** A new holder of a followed office, and how many others took a seat of it in the same load. */
export const HolderChangedTargetSchema = z
  .object({
    type: z.literal('office'),
    id: Id,
    person_id: Id,
    since: IsoDate,
    more_count: z.number().int().min(0).max(MAX_MORE_HOLDERS),
    bundle_id: Id,
    summary: NewsSummarySchema.optional(),
  })
  .strict();
export type HolderChangedTarget = z.infer<typeof HolderChangedTargetSchema>;

const MAX_STEP = 1000;

/** What a list now states of a candidacy that was already known, and how often it has come to this. */
export const CandidacyChangedTargetSchema = z
  .object({
    type: z.literal('candidacy'),
    id: Id,
    office_id: Id,
    person_id: Id,
    news: CandidacyNewsSchema,
    step: z.number().int().min(1).max(MAX_STEP),
  })
  .strict();
export type CandidacyChangedTarget = z.infer<typeof CandidacyChangedTargetSchema>;

/** The conversation of two that has begun. */
export const NewChatTargetSchema = z.object({ type: z.literal('conversation'), id: Id }).strict();
export type NewChatTarget = z.infer<typeof NewChatTargetSchema>;

/** An invitation into a group. */
export const GroupInvitedTargetSchema = z
  .object({ type: z.literal('invitation'), id: Id, room_id: Id })
  .strict();
export type GroupInvitedTarget = z.infer<typeof GroupInvitedTargetSchema>;

/** The UTC day of the follows that brought the discussions; which they are is read when it is listed. */
export const DiscussionAddedTargetSchema = z
  .object({ type: z.literal('discussions'), day: IsoDate })
  .strict();
export type DiscussionAddedTarget = z.infer<typeof DiscussionAddedTargetSchema>;

/** An answer to the recipient in a room, and its place there. */
export const RoomReplyTargetSchema = z
  .object({
    type: z.literal('room_message'),
    id: Id,
    room_id: Id,
    position: z.number().int().min(1),
  })
  .strict();
export type RoomReplyTarget = z.infer<typeof RoomReplyTargetSchema>;

/** The notification types whose rows these builders write. */
export type StoredNotificationType =
  | 'new_filing'
  | 'claim_prompt'
  | 'like'
  | 'comment'
  | 'reply'
  | 'repost'
  | 'follow'
  | 'tag'
  | 'help_offer'
  | 'claim_decision'
  | 'public_declaration'
  | 'deadline_reminder'
  | 'deadline_changed'
  | 'report_outcome'
  | 'account_notice'
  | 'admin_alert'
  | 'new_registration'
  | 'new_vote'
  | 'new_money'
  | 'government_ends'
  | 'result_certified'
  | 'holder_changed'
  | 'candidacy_changed'
  | 'new_chat'
  | 'group_invited'
  | 'discussion_added'
  | 'room_reply';

/** One notification row's stored columns, before its id and recipient are chosen. */
export type NotificationRowInput = {
  type: StoredNotificationType;
  actorId: string | null;
  target: Record<string, unknown>;
  groupKey: string | null;
  dedupeKey: string;
  pinned: boolean;
};

/**
 * The one schema each stored type's `target` is read with: the worker writes through the builders
 * below, and the API's hydration and the push loader parse through this map (D-432).
 */
export const TARGET_SCHEMAS = {
  new_filing: NewFilingTargetSchema,
  claim_prompt: ClaimPromptTargetSchema,
  like: PostTargetSchema,
  comment: CommentTargetSchema,
  reply: ReplyTargetSchema,
  repost: RepostTargetSchema,
  follow: FollowTargetSchema,
  tag: PostTargetSchema,
  help_offer: HelpOfferTargetSchema,
  claim_decision: ClaimDecisionTargetSchema,
  public_declaration: PublicDeclarationTargetSchema,
  deadline_reminder: DeadlineReminderTargetSchema,
  deadline_changed: DeadlineChangedTargetSchema,
  report_outcome: ReportOutcomeTargetSchema,
  account_notice: AccountNoticeTargetSchema,
  admin_alert: AdminAlertTargetSchema,
  new_registration: NewRegistrationTargetSchema,
  new_vote: NewVoteTargetSchema,
  new_money: NewMoneyTargetSchema,
  government_ends: GovernmentEndsTargetSchema,
  result_certified: ResultCertifiedTargetSchema,
  holder_changed: HolderChangedTargetSchema,
  candidacy_changed: CandidacyChangedTargetSchema,
  new_chat: NewChatTargetSchema,
  group_invited: GroupInvitedTargetSchema,
  discussion_added: DiscussionAddedTargetSchema,
  room_reply: RoomReplyTargetSchema,
} as const satisfies Record<StoredNotificationType, z.ZodType>;

/** The target schema of one stored notification type. */
export function targetSchemaFor<T extends StoredNotificationType>(
  type: T,
): (typeof TARGET_SCHEMAS)[T] {
  return TARGET_SCHEMAS[type];
}

// The UTC date a social dedupe key ends with: one row per actor, type and target a day.
function dated(utcDate: string): string {
  return IsoDate.parse(utcDate);
}

/** The row a like gives the post's author; the liker is the actor. Throws on a bad value. */
export function likeRow(input: {
  postId: string;
  actorId: string;
  utcDate: string;
}): NotificationRowInput {
  const target = PostTargetSchema.parse({ type: 'post', id: input.postId });
  const actorId = Id.parse(input.actorId);
  return {
    type: 'like',
    actorId,
    target,
    groupKey: `like:${target.id}`,
    dedupeKey: `like:${target.id}:${actorId}:${dated(input.utcDate)}`,
    pinned: false,
  };
}

/** The row a top-level comment gives the post's author; the commenter is the actor. */
export function commentRow(input: {
  commentId: string;
  postId: string;
  actorId: string;
  utcDate: string;
}): NotificationRowInput {
  const target = CommentTargetSchema.parse({
    type: 'comment',
    id: input.commentId,
    post_id: input.postId,
  });
  const actorId = Id.parse(input.actorId);
  return {
    type: 'comment',
    actorId,
    target,
    groupKey: `comment:${target.post_id}`,
    dedupeKey: `comment:${target.post_id}:${actorId}:${dated(input.utcDate)}`,
    pinned: false,
  };
}

/** The row a reply gives the parent comment's author (PC3C-45); the replier is the actor. */
export function replyRow(input: {
  replyId: string;
  postId: string;
  parentId: string;
  actorId: string;
  utcDate: string;
}): NotificationRowInput {
  const target = ReplyTargetSchema.parse({
    type: 'comment',
    id: input.replyId,
    post_id: input.postId,
    parent_id: input.parentId,
  });
  const actorId = Id.parse(input.actorId);
  return {
    type: 'reply',
    actorId,
    target,
    groupKey: `reply:${target.parent_id}`,
    dedupeKey: `reply:${target.parent_id}:${actorId}:${dated(input.utcDate)}`,
    pinned: false,
  };
}

/** The row a live repost gives the original's author; the reposter is the actor, one group per original. */
export function repostRow(input: {
  originalId: string;
  repostId: string;
  actorId: string;
  utcDate: string;
}): NotificationRowInput {
  const target = RepostTargetSchema.parse({
    type: 'post',
    id: input.originalId,
    repost_id: input.repostId,
  });
  const actorId = Id.parse(input.actorId);
  return {
    type: 'repost',
    actorId,
    target,
    groupKey: `repost:${target.id}`,
    dedupeKey: `repost:${target.id}:${actorId}:${dated(input.utcDate)}`,
    pinned: false,
  };
}

/** The row a follow gives the followed user; the follower is the actor. */
export function followRow(input: {
  recipientId: string;
  actorId: string;
  utcDate: string;
}): NotificationRowInput {
  const target = FollowTargetSchema.parse({ type: 'user', id: input.recipientId });
  const actorId = Id.parse(input.actorId);
  return {
    type: 'follow',
    actorId,
    target,
    groupKey: `follow:${target.id}`,
    dedupeKey: `follow:${target.id}:${actorId}:${dated(input.utcDate)}`,
    pinned: false,
  };
}

/** The row a live post gives each user it tags; the author is the actor, once per post. */
export function tagRow(input: { postId: string; authorId: string }): NotificationRowInput {
  const target = PostTargetSchema.parse({ type: 'post', id: input.postId });
  return {
    type: 'tag',
    actorId: Id.parse(input.authorId),
    target,
    // Every tag of a day is one group (PC3C-06).
    groupKey: 'tag',
    dedupeKey: `tag:${target.id}`,
    pinned: false,
  };
}

/** The row an "I'll help" offer gives the candidate user; the offerer is the actor. */
export function helpOfferRow(input: { offererId: string; utcDate: string }): NotificationRowInput {
  const target = HelpOfferTargetSchema.parse({ type: 'user', id: input.offererId });
  return {
    type: 'help_offer',
    actorId: target.id,
    target,
    // Every offer of a day is one group (PC3C-06).
    groupKey: 'help_offer',
    dedupeKey: `help_offer:${target.id}:${dated(input.utcDate)}`,
    pinned: false,
  };
}

/** The row that tells a claimant how their claim was decided; no actor. */
export function claimDecisionRow(input: {
  claimId: string;
  personId: string;
  decision: 'approved' | 'rejected' | 'revoked';
}): NotificationRowInput {
  const target = ClaimDecisionTargetSchema.parse({
    type: 'claim',
    id: input.claimId,
    person_id: input.personId,
    decision: input.decision,
  });
  return {
    type: 'claim_decision',
    actorId: null,
    target,
    groupKey: null,
    dedupeKey: `claim_decision:${target.id}:${target.decision}`,
    pinned: false,
  };
}

/** The row that tells a reporter how their report was decided. */
export function reportOutcomeRow(input: {
  reportId: string;
  outcome: 'actioned' | 'dismissed';
}): NotificationRowInput {
  const target = ReportOutcomeTargetSchema.parse({
    type: 'report',
    id: input.reportId,
    outcome: input.outcome,
  });
  return {
    type: 'report_outcome',
    actorId: null,
    target,
    groupKey: null,
    dedupeKey: `report_outcome:${target.id}`,
    pinned: false,
  };
}

/** The row a new candidacy gives a follower of its office or a declarer; no actor, not pinned. Throws on a bad id. */
export function newFilingRow(input: {
  candidacyId: string;
  officeId: string;
  personId: string;
}): NotificationRowInput {
  const target = NewFilingTargetSchema.parse({
    type: 'office',
    id: input.officeId,
    candidacy_id: input.candidacyId,
    person_id: input.personId,
  });
  return {
    type: 'new_filing',
    actorId: null,
    target,
    groupKey: null,
    dedupeKey: `new_filing:${target.candidacy_id}`,
    pinned: false,
  };
}

/** The pinned "Is this you?" row a new candidacy gives a declarer; no actor. Throws on a bad id. */
export function claimPromptRow(input: {
  candidacyId: string;
  officeId: string;
  personId: string;
}): NotificationRowInput {
  const target = ClaimPromptTargetSchema.parse({
    type: 'person',
    id: input.personId,
    office_id: input.officeId,
    candidacy_id: input.candidacyId,
  });
  return {
    type: 'claim_prompt',
    actorId: null,
    target,
    groupKey: null,
    dedupeKey: `claim_prompt:${target.candidacy_id}`,
    pinned: true,
  };
}

/** The row a registered candidacy gives a follower or a declarer of its office; no actor. */
export function newRegistrationRow(input: {
  candidacyId: string;
  officeId: string;
  personId: string;
}): NotificationRowInput {
  const target = NewRegistrationTargetSchema.parse({
    type: 'candidacy',
    id: input.candidacyId,
    office_id: input.officeId,
    person_id: input.personId,
  });
  return {
    type: 'new_registration',
    actorId: null,
    target,
    groupKey: null,
    dedupeKey: `new_registration:${target.id}`,
    pinned: false,
  };
}

/** The dedupe key of the row that tells of a holder's votes in one records bundle. */
export function newVoteKey(input: {
  officeId: string;
  personId: string;
  bundleId: string;
}): string {
  return `new_vote:${Id.parse(input.officeId)}:${Id.parse(input.personId)}:${Id.parse(input.bundleId)}`;
}

/**
 * The row a holder's recorded votes in one records bundle give a follower of the office or of the
 * holder, with nothing in it that says which: grouped by office, holder and vote date, one per office,
 * holder and bundle. Throws on a value its schema refuses.
 */
export function newVoteRow(input: {
  officeId: string;
  personId: string;
  bundleId: string;
  voteDate: string;
  rollCallCount: number;
  issueIds: readonly string[];
  headlineRollCallId: string;
}): NotificationRowInput {
  const target = NewVoteTargetSchema.parse({
    type: 'office',
    id: input.officeId,
    person_id: input.personId,
    vote_date: input.voteDate,
    roll_call_count: input.rollCallCount,
    issue_ids: [...input.issueIds],
    headline_roll_call_id: input.headlineRollCallId,
  });
  return {
    type: 'new_vote',
    actorId: null,
    target,
    groupKey: `new_vote:${target.id}:${target.person_id}:${target.vote_date}`,
    dedupeKey: newVoteKey(input),
    pinned: false,
  };
}

/**
 * The row a person's new cycle total in one money bundle gives a follower of an office the person
 * holds or runs for: grouped by office, one per office, person and bundle. Throws on a bad value.
 */
export function newMoneyRow(input: {
  officeId: string;
  personId: string;
  bundleId: string;
  scope: string;
  cycle: number;
}): NotificationRowInput {
  const target = NewMoneyTargetSchema.parse({
    type: 'office',
    id: input.officeId,
    person_id: input.personId,
    scope: input.scope,
    cycle: input.cycle,
  });
  return {
    type: 'new_money',
    actorId: null,
    target,
    groupKey: `new_money:${target.id}`,
    dedupeKey: `new_money:${target.id}:${target.person_id}:${Id.parse(input.bundleId)}`,
    pinned: false,
  };
}

// One row for many offices is one per load.
function newsDedupeKey(
  type: string,
  target: { bundle_id: string; summary?: unknown },
  own: string,
) {
  return target.summary === undefined ? `${type}:${own}` : `${type}:load:${target.bundle_id}`;
}

/**
 * The row certified results give a follower of the office: one per office and election day, however
 * many contests of the office that day settled and however often the results are loaded. With a
 * `summary`, the one row for many offices.
 */
export function resultCertifiedRow(input: {
  officeId: string;
  electionDate: string;
  bundleId: string;
  summary?: NewsSummary | undefined;
}): NotificationRowInput {
  const target = ResultCertifiedTargetSchema.parse({
    type: 'office',
    id: input.officeId,
    election_date: input.electionDate,
    bundle_id: input.bundleId,
    ...(input.summary === undefined ? {} : { summary: input.summary }),
  });
  return {
    type: 'result_certified',
    actorId: null,
    target,
    groupKey: null,
    dedupeKey: newsDedupeKey('result_certified', target, `${target.id}:${target.election_date}`),
    pinned: false,
  };
}

/**
 * The row a new holder gives a follower of the office: one per office and person. With a `summary`,
 * the one row for many offices.
 */
export function holderChangedRow(input: {
  officeId: string;
  personId: string;
  since: string;
  moreCount: number;
  bundleId: string;
  summary?: NewsSummary | undefined;
}): NotificationRowInput {
  const target = HolderChangedTargetSchema.parse({
    type: 'office',
    id: input.officeId,
    person_id: input.personId,
    since: input.since,
    more_count: input.moreCount,
    bundle_id: input.bundleId,
    ...(input.summary === undefined ? {} : { summary: input.summary }),
  });
  return {
    type: 'holder_changed',
    actorId: null,
    target,
    groupKey: null,
    dedupeKey: newsDedupeKey('holder_changed', target, `${target.id}:${target.person_id}`),
    pinned: false,
  };
}

/**
 * The row of what a list now states of a known candidacy; no actor. The key names the news and its
 * step, so neither a list read again nor a load undone and made again gives a second row. `contestId`
 * names the person's candidacies in one election together: the same news of a second party line is
 * one. Throws on a value its schema refuses.
 */
export function candidacyChangedRow(input: {
  candidacyId: string;
  contestId: string;
  officeId: string;
  personId: string;
  news: CandidacyNews;
  step: number;
}): NotificationRowInput {
  const target = CandidacyChangedTargetSchema.parse({
    type: 'candidacy',
    id: input.candidacyId,
    office_id: input.officeId,
    person_id: input.personId,
    news: input.news,
    step: input.step,
  });
  return {
    type: 'candidacy_changed',
    actorId: null,
    target,
    groupKey: null,
    dedupeKey: `candidacy:${Id.parse(input.contestId)}:${target.news}:${String(target.step)}`,
    pinned: false,
  };
}

// The account notices that can recur on one subject carry the UTC date in their dedupe key (D-432).
const DATED_NOTICES: ReadonlySet<AccountNoticeKind> = new Set([
  'suspended',
  'restored',
  'profile_reset',
  'links_approved',
  'links_rejected',
  'chat_removed',
  'chat_read_only',
]);

/** The row a public declaration gives each recipient; the declarer is the actor. Throws on a bad id. */
export function publicDeclarationRow(input: {
  declarationId: string;
  officeId: string;
  declarerId: string;
}): NotificationRowInput {
  const target = PublicDeclarationTargetSchema.parse({
    type: 'declaration',
    id: input.declarationId,
    office_id: input.officeId,
  });
  return {
    type: 'public_declaration',
    actorId: Id.parse(input.declarerId),
    target,
    groupKey: null,
    dedupeKey: `public_declaration:${target.id}`,
    pinned: false,
  };
}

/**
 * The row of one filing-deadline reminder: `days` whole days left (0 to 30) at the reminder
 * `threshold`; `declarationId` null for a followed office, `closesTime` null when not sourced.
 * The dedupe key names the day counted to, so tracks closing on one day give one row and a track
 * closing on another day, or a deadline that moved, its own (D-1115). With `again`, the user ran for
 * the office before, the key names the run too: a reminder of the ended run is not this one's.
 * With `unsettled`, sources differ on the day: one row for the election, whatever day it counts to.
 * Throws on a value its schema refuses.
 */
export function deadlineReminderRow(input: {
  electionId: string;
  officeId: string;
  declarationId: string | null;
  again?: boolean;
  days: number;
  threshold: ReminderThreshold;
  closesOn: string;
  closesTime: string | null;
  unsettled?: boolean;
}): NotificationRowInput {
  const target = DeadlineReminderTargetSchema.parse({
    type: 'election',
    id: input.electionId,
    office_id: input.officeId,
    declaration_id: input.declarationId,
    days: input.days,
    threshold: input.threshold,
    closes_on: input.closesOn,
    closes_time: input.closesTime,
    ...(input.unsettled === true ? { unsettled: true } : {}),
  });
  const counted =
    target.unsettled === true ? 'unsettled' : `${target.closes_on}:${String(target.threshold)}`;
  const key = `deadline:${target.id}:filing:${counted}`;
  return {
    type: 'deadline_reminder',
    actorId: null,
    target,
    groupKey: null,
    dedupeKey:
      input.again === true && target.declaration_id !== null
        ? `${key}:${target.declaration_id}`
        : key,
    pinned: false,
  };
}

/**
 * The pinned row of a changed deadline or requirement: the changes as three parallel arrays in
 * the event's order. With `bundleId` null (an admin correction) the dedupe key carries `utcDate`,
 * the caller's UTC `YYYY-MM-DD`. Throws on a value its schema refuses.
 */
export function deadlineChangedRow(input: {
  targetType: 'election' | 'office';
  targetId: string;
  officeId: string;
  declarationId: string;
  bundleId: string | null;
  changes: readonly DeadlineChange[];
  utcDate: string;
}): NotificationRowInput {
  const target = DeadlineChangedTargetSchema.parse({
    type: input.targetType,
    id: input.targetId,
    office_id: input.officeId,
    declaration_id: input.declarationId,
    bundle_id: input.bundleId,
    fields: input.changes.map((change) => change.field),
    old: input.changes.map((change) => change.old),
    new: input.changes.map((change) => change.new),
  });
  const suffix = target.bundle_id ?? IsoDate.parse(input.utcDate);
  return {
    type: 'deadline_changed',
    actorId: null,
    target,
    groupKey: null,
    dedupeKey: `deadline_changed:${target.declaration_id}:${suffix}`,
    pinned: true,
  };
}

/**
 * The pinned row that tells a runner the government of the office has a last day. Its dedupe key
 * names the run alone: a day that moves later is not told again. Throws on a bad id.
 */
export function governmentEndsRow(input: {
  declarationId: string;
  officeId: string;
  bundleId: string;
}): NotificationRowInput {
  const target = GovernmentEndsTargetSchema.parse({
    type: 'declaration',
    id: input.declarationId,
    office_id: input.officeId,
    bundle_id: input.bundleId,
  });
  return {
    type: 'government_ends',
    actorId: null,
    target,
    groupKey: null,
    dedupeKey: `government_ends:${target.id}`,
    pinned: true,
  };
}

/**
 * The row of a notice about the recipient's own account. The kinds that can recur on one subject
 * append `utcDate`, the caller's UTC `YYYY-MM-DD`, to the dedupe key. `occasionId` is appended when
 * given: what happened, where the subject is only the place it happened in. Throws on a bad value.
 */
export function accountNoticeRow(input: {
  recipientId: string;
  kind: AccountNoticeKind;
  subjectType: AccountNoticeSubjectType;
  subjectId: string;
  utcDate: string;
  occasionId?: string;
}): NotificationRowInput {
  const target = AccountNoticeTargetSchema.parse({
    type: 'user',
    id: input.recipientId,
    notice: input.kind,
    subject_type: input.subjectType,
    subject_id: input.subjectId,
  });
  const occasion = input.occasionId === undefined ? '' : `:${Id.parse(input.occasionId)}`;
  const base = `account_notice:${target.notice}:${target.subject_id}${occasion}`;
  return {
    type: 'account_notice',
    actorId: null,
    target,
    groupKey: null,
    dedupeKey: DATED_NOTICES.has(target.notice) ? `${base}:${IsoDate.parse(input.utcDate)}` : base,
    pinned: false,
  };
}

// The admin alerts that J-reports.sla and the dispute clock repeat once a day carry the UTC date.
const DATED_ADMIN_ALERTS: ReadonlySet<AdminAlertKind> = new Set([
  'removal_overdue',
  'cybertip_task',
  'record_report_overdue',
]);

/**
 * The row of an alert to one admin: the subject's queue target and no actor. `removal_due` takes
 * its window (`12h` or `2h`), which the caller reads from the request's due time; the kinds
 * repeated daily append `utcDate`, the caller's UTC `YYYY-MM-DD`. Throws on a bad value, and
 * RangeError for a `removal_due` alert without a window or another kind with one.
 */
export function adminAlertRow(input: {
  kind: AdminAlertKind;
  subjectType: AdminAlertSubjectType;
  subjectId: string;
  utcDate: string;
  window: '12h' | '2h' | null;
}): NotificationRowInput {
  const target = AdminAlertTargetSchema.parse({
    type: 'queue',
    id: input.subjectId,
    alert: input.kind,
    subject_type: input.subjectType,
  });
  const base = `admin_alert:${target.alert}:${target.id}`;
  let dedupeKey = base;
  if (target.alert === 'removal_due') {
    if (input.window === null) {
      throw new RangeError('A removal_due alert needs its window');
    }
    dedupeKey = `${base}:${input.window}`;
  } else if (input.window !== null) {
    throw new RangeError('Only a removal_due alert has a window');
  } else if (DATED_ADMIN_ALERTS.has(target.alert)) {
    dedupeKey = `${base}:${IsoDate.parse(input.utcDate)}`;
  }
  return {
    type: 'admin_alert',
    actorId: null,
    target,
    groupKey: null,
    dedupeKey,
    pinned: false,
  };
}

/** The dedupe key of the row that says a conversation has begun. */
export function newChatKey(conversationId: string): string {
  return `new_chat:${conversationId}`;
}

/** The group of the answers to a person in one room. */
export function roomReplyGroup(roomId: string): string {
  return `room_reply:${roomId}`;
}

/** The row that somebody wrote to the recipient for the first time, or accepted their request. */
export function newChatRow(input: {
  conversationId: string;
  otherId: string;
}): NotificationRowInput {
  const target = NewChatTargetSchema.parse({ type: 'conversation', id: input.conversationId });
  return {
    type: 'new_chat',
    actorId: Id.parse(input.otherId),
    target,
    groupKey: null,
    dedupeKey: newChatKey(target.id),
    pinned: false,
  };
}

/** The row of an invitation: one a UTC day for all that one person invites the recipient to. */
export function groupInvitedRow(input: {
  invitationId: string;
  roomId: string;
  inviterId: string;
  day: string;
}): NotificationRowInput {
  const target = GroupInvitedTargetSchema.parse({
    type: 'invitation',
    id: input.invitationId,
    room_id: input.roomId,
  });
  const inviterId = Id.parse(input.inviterId);
  return {
    type: 'group_invited',
    actorId: inviterId,
    target,
    groupKey: null,
    dedupeKey: `group_invited:${inviterId}:${IsoDate.parse(input.day)}`,
    pinned: false,
  };
}

/** One row for all the discussions the follows of a UTC day brought. */
export function discussionAddedRow(input: { day: string }): NotificationRowInput {
  const target = DiscussionAddedTargetSchema.parse({ type: 'discussions', day: input.day });
  return {
    type: 'discussion_added',
    actorId: null,
    target,
    groupKey: null,
    dedupeKey: `discussion_added:${target.day}`,
    pinned: false,
  };
}

export function roomReplyRow(input: {
  messageId: string;
  roomId: string;
  position: number;
  senderId: string;
}): NotificationRowInput {
  const target = RoomReplyTargetSchema.parse({
    type: 'room_message',
    id: input.messageId,
    room_id: input.roomId,
    position: input.position,
  });
  return {
    type: 'room_reply',
    actorId: Id.parse(input.senderId),
    target,
    groupKey: roomReplyGroup(target.room_id),
    dedupeKey: `room_reply:${target.id}`,
    pinned: false,
  };
}
