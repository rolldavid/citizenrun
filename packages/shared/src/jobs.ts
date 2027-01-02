import { z } from 'zod';
import { TrackSchema } from './bundle/common.ts';
import { CandidacyNewsSchema } from './notifications/candidacy-news.ts';
import { SuspendedReasonSchema } from './schemas/me.ts';

// Every queue name and payload schema, so the API enqueues exactly what the worker consumes. A
// payload holds ids and small scalars only. A name and its schema arrive with the job's handler.

const Id = z.uuid();
const Empty = z.object({}).strict();

export const JOB_NAMES = [
  'ops.dead',
  'ops.alert',
  'ops.heartbeat',
  'backup.check',
  'db.connections-check',
  'cost.check',
  'account.delete',
  'account.export',
  'cleanup.retention',
  'uploads.cleanup',
  'media.process.image',
  'notify.email',
  'bundle.poll',
  'bundle.load',
  'bundle.revert',
  'score.issues',
  'db.size-check',
  'field-reports.export',
  'score.offices',
  'tiles.prewarm',
  'notify.event',
  'notify.push',
  'notify.push-receipts',
  'notify.deadlines',
  // m5
  'media.process.video',
  'moderate.text',
  'moderate.release',
  'moderate.photo',
  'moderate.sweep',
  'legal.hold',
  'legal.destroy',
  // built early with the dispute clock (D-976)
  'reports.sla',
  'ai.ledger-sync',
  'replay.log',
  // m6
  'suggestions.build',
  'affinity.decay',
  'ml.export',
  'models.poll',
  'partitions.ensure',
  // m8
  'filings.poll',
  'filings.match',
  // m9
  'sitemap.build',
  // m14
  'money.poll',
  'money.load',
  'record-reports.export',
  'record-overrides.export',
  'record-reports.sla',
  // D-986
  'data-ops.ingest',
  'data-ops.save-copy',
  'data-ops.digest',
  'data-engine.sync',
  // m15
  'records.poll',
  'records.load',
  'record-notices.send',
  // D-1087
  'places.overlaps',
  // The rooms
  'rooms.sweep-joins',
  'rooms.reconcile',
  'rooms.refresh-author',
  'rooms.fill',
  // Activity
  'activity.read',
  'notify.walk',
  // The files of the chats
  'media.process.file',
  'keylog.run',
  // D-1233
  'zip-shares.load',
  'bundle.keep',
] as const;
export type JobName = (typeof JOB_NAMES)[number];

/**
 * A pg-boss queue policy this product uses. `exclusive` keeps one queued-or-active job per
 * singleton key, which `standard` does not (04's one-hold-per-key rule).
 */
export type QueuePolicy = 'standard' | 'singleton' | 'stately' | 'exclusive';

/**
 * Each queue's pg-boss policy, the one place it is written: the worker, the seed and the test
 * harness create queues with it, and pg-boss fixes a queue's policy when the queue is created.
 */
export const JOB_POLICIES = {
  'ops.dead': 'standard',
  'ops.alert': 'standard',
  'ops.heartbeat': 'stately',
  'backup.check': 'stately',
  'db.connections-check': 'stately',
  'cost.check': 'stately',
  'account.delete': 'standard',
  'account.export': 'standard',
  'cleanup.retention': 'stately',
  'uploads.cleanup': 'standard',
  'media.process.image': 'standard',
  'notify.email': 'standard',
  'bundle.poll': 'singleton',
  'bundle.load': 'singleton',
  'bundle.revert': 'singleton',
  'score.issues': 'standard',
  'db.size-check': 'stately',
  'field-reports.export': 'stately',
  'score.offices': 'stately', // D-1003: a queued rescore absorbs later sends
  'tiles.prewarm': 'stately',
  'notify.event': 'standard',
  'notify.push': 'standard',
  'notify.push-receipts': 'standard',
  'notify.deadlines': 'stately',
  'media.process.video': 'standard',
  'moderate.text': 'standard',
  'moderate.release': 'standard',
  'moderate.photo': 'standard',
  'moderate.sweep': 'stately',
  'legal.hold': 'exclusive',
  'legal.destroy': 'standard',
  'reports.sla': 'stately',
  'ai.ledger-sync': 'stately',
  'replay.log': 'standard',
  'suggestions.build': 'stately',
  'affinity.decay': 'stately',
  'ml.export': 'stately',
  'models.poll': 'stately',
  'partitions.ensure': 'stately',
  'filings.poll': 'singleton',
  'filings.match': 'singleton',
  'sitemap.build': 'stately',
  'money.poll': 'singleton',
  'money.load': 'singleton',
  'record-reports.export': 'stately',
  'record-overrides.export': 'stately',
  'record-reports.sla': 'stately',
  'data-ops.ingest': 'stately',
  'data-ops.save-copy': 'standard',
  'data-ops.digest': 'stately',
  'data-engine.sync': 'stately',
  'records.poll': 'singleton',
  'records.load': 'singleton',
  'record-notices.send': 'singleton',
  'places.overlaps': 'stately',
  'rooms.sweep-joins': 'stately',
  'rooms.reconcile': 'stately',
  'activity.read': 'stately',
  'notify.walk': 'standard',
  'rooms.refresh-author': 'standard',
  'rooms.fill': 'stately',
  'media.process.file': 'standard',
  'keylog.run': 'stately',
  'zip-shares.load': 'stately',
  'bundle.keep': 'stately',
} as const satisfies Record<JobName, QueuePolicy>;

/** The kinds of ops alert whose sending step exists. */
export const OpsAlertKindSchema = z.enum([
  'job_failed',
  'dump_stale',
  'connections_high',
  'db_size_high',
  'db_logging_paused',
  'partition_missing',
  'bundle_stale',
  'bundle_rejected',
  'bundle_held',
  'bundle_blocked',
  'lane_late',
  'parts_behind',
  'filings_missing',
  'filings_incomplete',
  'filings_withdrawal_gate',
  'model_rejected',
  'push_credentials',
  // The provider of emails refused one about a way in or a code for a reason of ours (D-1257).
  'email_refused',
  'cost_projection',
  'results_dark_states',
  'legal_hold_expiring',
  'visitor_reading_high',
  'reads_degraded',
  'sweep_stopped',
  'pipeline_job_alarm',
  'moderation_digest',
  'stuck_items',
  'data_digest',
  'protected_chats_growing',
  'protected_answer_left_out',
  'key_log_unset',
  'key_log_stopped',
  'key_log_late',
  'key_log_refused',
  'key_log_dump_stale',
  'database_put_back',
  'restore_mark_stuck',
  'worker_away_at_start',
  'store_key_changed',
  'key_log_damaged',
]);
export type OpsAlertKind = z.infer<typeof OpsAlertKindSchema>;

/** The kinds of moderation entry in the replay log (OPS-replay-log). */
export const ReplayKindSchema = z.enum([
  'post_removed',
  'post_restored',
  // Deleted for good at its author's request; nothing restores it.
  'post_deleted',
  'comment_removed',
  'comment_restored',
  'comment_deleted',
  // A direct message, by a legal hold; nothing restores it.
  'message_removed',
  'user_suspended',
  'user_restored',
  'room_message_removed',
  'room_message_restored',
  'room_sanctioned',
  'room_sanction_lifted',
  'room_state_set',
]);

// The vocabularies of the notification jobs. Each is a standalone schema until its queue name joins
// JOB_NAMES with the job's handler (D-432).

// A date, an `HH:MM` time or an integer: the only values a deadline change carries.
const Scalar = z.union([z.iso.date(), z.string().regex(/^\d{2}:\d{2}$/), z.number().int()]);

/** The kinds of notice an account receives (D-432). */
export const AccountNoticeKindSchema = z.enum([
  'suspended',
  'restored',
  'content_removed',
  'post_failed',
  'export_ready',
  'profile_reset',
  'links_approved',
  'links_rejected',
  // The platform took the person out of a room, or lets them only read in it.
  'chat_removed',
  'chat_read_only',
  // A way to sign in was added to the account, asked for by who has lost theirs, or taken off it
  // (D-1230, D-1231, D-1235).
  'way_in_added',
  'way_in_requested',
  'way_in_removed',
  'way_in_not_added',
]);
export type AccountNoticeKind = z.infer<typeof AccountNoticeKindSchema>;

/** The kinds of alert every admin receives (D-432). */
export const AdminAlertKindSchema = z.enum([
  'child_safety_report',
  'intimate_image_report',
  'intimate_image_request',
  'threat_report',
  'auto_hidden',
  'report_sla',
  'removal_due',
  'removal_overdue',
  'cybertip_task',
  'record_report_due',
  'record_report_overdue',
]);
export type AdminAlertKind = z.infer<typeof AdminAlertKindSchema>;

/** The notification types whose pushes are batched per user and type (D-238). */
export const GroupedPushTypeSchema = z.enum([
  'like',
  'comment',
  'reply',
  'repost',
  'follow',
  'tag',
  'help_offer',
  'public_declaration',
  'new_filing',
  'new_registration',
  'candidacy_changed',
  'new_vote',
  'new_money',
  'result_certified',
  'holder_changed',
  'room_reply',
]);
export type GroupedPushType = z.infer<typeof GroupedPushTypeSchema>;

// Where a deadline value stands: the election itself, one of its filing tracks, or the office.
const DeadlinePlaceSchema = z.enum(['election', ...TrackSchema.options, 'office']);

/** One changed deadline value: dates, `HH:MM` and integers only; null for text fields and unknown values. */
export const DeadlineChangeSchema = z
  .object({
    field: z.enum([
      'election_date',
      'opens_on',
      'closes_on',
      'closes_time',
      'petition_opens',
      'petition_due',
      'fee_cents',
      'signatures',
      'where_to_file',
      'eligibility',
      'form_status',
    ]),
    old: Scalar.nullable(),
    new: Scalar.nullable(),
    // Set only for the field 'form_status'.
    formId: Id.nullable(),
    // Every place the field changed on, with its own values, so a change can be told from one that
    // was undone (D-1115); `old` and `new` above are the first place's. Absent for text fields, an
    // admin's correction and a job queued before the field existed.
    places: z
      .array(
        z
          .object({
            at: DeadlinePlaceSchema,
            old: Scalar.nullable(),
            new: Scalar.nullable(),
          })
          .strict(),
      )
      .min(1)
      .max(DeadlinePlaceSchema.options.length)
      .optional(),
  })
  .strict();
export type DeadlineChange = z.infer<typeof DeadlineChangeSchema>;
export type DeadlineChangeField = DeadlineChange['field'];
export type DeadlinePlace = z.infer<typeof DeadlinePlaceSchema>;

// A records body's key, as record-notices.send carries it.
const RecordBodyKey = z.string().regex(/^[a-z0-9:_-]{1,80}$/);
// A money scope: federal, a state's two-letter code, or a local scope `<ST>-<LOCAL>`.
const MoneyScope = z.string().regex(/^(federal|[A-Z]{2}(-[A-Z0-9]{2,8})?)$/);

// When a notice of a bundle that was still loading first waited, in epoch milliseconds; absent until
// then (D-1115).
const WaitingSinceMs = z.number().int().positive().optional();

const NewCandidacyEvent = z
  .object({
    event: z.literal('new_candidacy'),
    candidacyId: Id,
    bundleId: Id.nullable(),
    waitingSinceMs: WaitingSinceMs,
  })
  .strict();
// A candidacy that is only committee_registered (D-945).
const NewRegistrationEvent = z
  .object({
    event: z.literal('new_registration'),
    candidacyId: Id,
    bundleId: Id.nullable(),
    waitingSinceMs: WaitingSinceMs,
  })
  .strict();
// A list changed what is known of a candidacy (D-1180): the news, and how often it has come to it.
const CandidacyChangedEvent = z
  .object({
    event: z.literal('candidacy_changed'),
    candidacyId: Id,
    news: CandidacyNewsSchema,
    step: z.number().int().positive(),
    bundleId: Id,
    waitingSinceMs: WaitingSinceMs,
  })
  .strict();

// The roll calls a records load inserted for one body, read from the bundle's stats (D-945).
const NewVotesEvent = z
  .object({
    event: z.literal('new_votes'),
    bundleId: Id,
    bodyKey: RecordBodyKey,
    waitingSinceMs: WaitingSinceMs,
  })
  .strict();
// The people whose covered cycle total a money load changed in one scope (D-948).
const NewMoneyEvent = z
  .object({
    event: z.literal('new_money'),
    bundleId: Id,
    scope: MoneyScope,
    waitingSinceMs: WaitingSinceMs,
  })
  .strict();
// The certified results and the new holders of a full load, read from its records.
const OfficeNewsEvent = z
  .object({ event: z.literal('office_news'), bundleId: Id, waitingSinceMs: WaitingSinceMs })
  .strict();

/** The news a load of the records, the money or a full one brings. */
export const LoadNewsEventSchema = z.discriminatedUnion('event', [
  NewVotesEvent,
  NewMoneyEvent,
  OfficeNewsEvent,
]);
export type LoadNewsEvent = z.infer<typeof LoadNewsEventSchema>;

/**
 * Where the telling of a load's news goes on: whose followers, in the order they are told, and the
 * follower accounts made since `accountsSinceMs`. It names no follower.
 */
export const LoadNewsPlaceSchema = z
  .object({
    part: z.enum(['office', 'person', 'result_certified', 'holder_changed']),
    targetId: Id.nullable(),
    personId: Id.nullable(),
    accountsSinceMs: z.number().int().nonnegative(),
  })
  .strict();
export type LoadNewsPlace = z.infer<typeof LoadNewsPlaceSchema>;

/** The rest of the followers the news of a load goes to. */
export const LoadNewsWalkSchema = z
  .object({ load: LoadNewsEventSchema, from: LoadNewsPlaceSchema })
  .strict();

/** The events all followers of an office and of a person hear of, one page of them at a time. */
export const FollowedEventSchema = z.discriminatedUnion('event', [
  NewCandidacyEvent,
  NewRegistrationEvent,
  CandidacyChangedEvent,
]);
export type FollowedEvent = z.infer<typeof FollowedEventSchema>;

/**
 * One page of the followers a notice goes to: those of `targetId` who followed before `before`, in
 * microseconds since 1970, the newest first. It names no follower. `walkId` tells two walks of the
 * same news apart.
 */
const CandidacyWalkSchema = z
  .object({
    walkId: Id,
    about: FollowedEventSchema,
    targetType: z.enum(['office', 'person']),
    targetId: Id,
    before: z.number().int().positive().nullable(),
  })
  .strict();

export const NotifyWalkSchema = z.union([CandidacyWalkSchema, LoadNewsWalkSchema]);
export type NotifyWalk = z.infer<typeof NotifyWalkSchema>;

/** The events a `notify.event` job turns into notifications (D-432). */
export const NotifyEventSchema = z.discriminatedUnion('event', [
  z.object({ event: z.literal('like'), postId: Id, actorId: Id }).strict(),
  z.object({ event: z.literal('comment_live'), commentId: Id }).strict(),
  z.object({ event: z.literal('repost'), repostId: Id }).strict(),
  z
    .object({
      event: z.literal('follow'),
      followerId: Id,
      targetType: z.enum(['user', 'person']),
      targetId: Id,
    })
    .strict(),
  z.object({ event: z.literal('post_live'), postId: Id }).strict(),
  z.object({ event: z.literal('help_offer'), userId: Id, candidateUserId: Id }).strict(),
  NewCandidacyEvent,
  NewRegistrationEvent,
  z.object({ event: z.literal('public_declaration'), declarationId: Id }).strict(),
  z
    .object({
      event: z.literal('deadline_changed'),
      declarationId: Id,
      officeId: Id,
      electionId: Id.nullable(),
      // Both null when raised by an admin correction rather than a bundle (D-432).
      bundleId: Id.nullable(),
      changes: z.array(DeadlineChangeSchema).min(1).max(20),
      waitingSinceMs: WaitingSinceMs,
    })
    .strict(),
  z.object({ event: z.literal('claim_decided'), claimId: Id }).strict(),
  z.object({ event: z.literal('report_decided'), reportId: Id }).strict(),
  z
    .object({
      event: z.literal('account_notice'),
      userId: Id,
      kind: AccountNoticeKindSchema,
      subjectType: z.enum(['user', 'post', 'comment', 'declaration', 'export', 'person', 'room']),
      subjectId: Id,
    })
    .strict(),
  // Carries no window: J-notify.event derives removal_due's ':12h' or ':2h' from the request's
  // due_at. `record_report` is the subject of the dispute clock's two kinds.
  z
    .object({
      event: z.literal('admin_alert'),
      kind: AdminAlertKindSchema,
      subjectType: z.enum([
        'report',
        'removal_request',
        'post',
        'comment',
        'legal_hold',
        'record_report',
      ]),
      subjectId: Id,
    })
    .strict()
    // A record report's two kinds name a record report, and no other kind does.
    .refine(
      (alert) =>
        (alert.kind === 'record_report_due' || alert.kind === 'record_report_overdue') ===
        (alert.subjectType === 'record_report'),
      { message: 'a record report alert names a record report' },
    ),
  NewVotesEvent,
  NewMoneyEvent,
  // A bundle gives the government of a declared office its first last day (D-1111).
  z
    .object({
      event: z.literal('government_ends'),
      declarationId: Id,
      officeId: Id,
      bundleId: Id,
      waitingSinceMs: WaitingSinceMs,
    })
    .strict(),
  OfficeNewsEvent,
  CandidacyChangedEvent,
  // The chats, by ids only. Membership, block and message are looked at again before anything is told.
  // A direct conversation became active, with its first message or by the accepted request.
  z.object({ event: z.literal('chat_started'), conversationId: Id, userId: Id }).strict(),
  // A follow brought the discussion of its record.
  z.object({ event: z.literal('discussion_added'), userId: Id, roomId: Id }).strict(),
  z.object({ event: z.literal('group_invited'), invitationId: Id }).strict(),
  z.object({ event: z.literal('room_reply'), messageId: Id }).strict(),
  z.object({ event: z.literal('group_active'), roomId: Id }).strict(),
]);
export type NotifyEvent = z.infer<typeof NotifyEventSchema>;

const SessionIds = z.array(Id).min(1).max(10).nullable();

/** What a `notify.push` job sends: one stored notification, a batched group of one type, or one message. */
export const NotifyPushSchema = z.discriminatedUnion('kind', [
  z
    .object({ kind: z.literal('notification'), notificationId: Id, sessionIds: SessionIds })
    .strict(),
  z
    .object({
      kind: z.literal('group'),
      userId: Id,
      type: GroupedPushTypeSchema,
      sessionIds: SessionIds,
    })
    .strict(),
  z
    .object({ kind: z.literal('message'), messageId: Id, recipientId: Id, sessionIds: SessionIds })
    .strict(),
  // Something new in a group: it has no row in Activity.
  z
    .object({
      kind: z.literal('group_active'),
      roomId: Id,
      recipientId: Id,
      sessionIds: SessionIds,
    })
    .strict(),
  // Something waits in a protected chat. It names no chat, so that no job says who wrote to whom.
  z.object({ kind: z.literal('waiting'), userId: Id, sessionIds: SessionIds }).strict(),
  // Devices that another one logged out. They are read from closed_sessions, which names no account (D-1257).
  z.object({ kind: z.literal('signed_out') }).strict(),
]);
export type NotifyPush = z.infer<typeof NotifyPushSchema>;

// The payloads of the media, moderation and compliance queues. Each stands alone until its queue
// name joins JOB_NAMES with the job's handler, or with its first sender.

/** The kinds of public text a screening job reads; never a message (D-288). */
export const ModeratedTextKindSchema = z.enum(['caption', 'comment', 'bio']);
export type ModeratedTextKind = z.infer<typeof ModeratedTextKindSchema>;

/**
 * The photo, video or file of a chat message. `heldBy`: the word list its words are on; once it is ready the message then waits for a look
 * at its text instead of being shown.
 */
const ChatMediaSchema = z
  .object({
    target: z.literal('chat'),
    attachmentId: Id,
    heldBy: z.enum(['slurs', 'threats']).nullable(),
  })
  .strict();

export const MediaProcessVideoPayloadSchema = z.discriminatedUnion('target', [
  z.object({ target: z.literal('post_media'), mediaId: Id }).strict(),
  // A file that has arrived and whose post does not exist yet.
  z.object({ target: z.literal('upload'), uploadId: Id }).strict(),
  ChatMediaSchema,
]);

export const ModerateTextPayloadSchema = z
  .object({
    kind: ModeratedTextKindSchema,
    targetId: Id,
    reason: z.enum(['keyword', 'new_account', 'report']),
  })
  .strict();

export const ModerateReleasePayloadSchema = z
  .object({ kind: ModeratedTextKindSchema, targetId: Id })
  .strict();

export const ModeratePhotoPayloadSchema = z.discriminatedUnion('target', [
  z.object({ target: z.literal('post_media'), mediaId: Id }).strict(),
  z.object({ target: z.literal('avatar'), userId: Id, uploadId: Id }).strict(),
  z.object({ target: z.literal('person_photo'), personId: Id, uploadId: Id }).strict(),
]);

export const ModerateSweepPayloadSchema = Empty;

export const LegalHoldPayloadSchema = z
  .object({
    holdId: Id,
    reason: z.enum(['ncmec_report', 'preservation_request']),
    targetType: z.enum(['post', 'post_media', 'comment', 'message', 'user', 'room_message']),
    targetId: Id,
    adminId: Id.nullable(),
  })
  .strict();

export const LegalDestroyPayloadSchema = z.object({ holdId: Id, adminId: Id }).strict();

/** The places of the store J-cleanup.retention W1 reads. */
export const SWEEP_PLACES = ['chats', 'incoming', 'trees', 'copies'] as const;
export type SweepPlace = (typeof SWEEP_PLACES)[number];
export const SweepAllowanceSchema = z
  .object({ place: z.enum(SWEEP_PLACES), objects: z.int().min(1).max(10_000_000) })
  .strict();
export type SweepAllowance = z.infer<typeof SweepAllowanceSchema>;

export const ReportsSlaPayloadSchema = z.object({ scope: z.enum(['hourly', 'digest']) }).strict();

export const AiLedgerSyncPayloadSchema = Empty;

const ModerationReplaySchema = z
  .object({
    kind: ReplayKindSchema,
    // The post, comment, message, room message, room or user id; a sanction names the user.
    targetId: Id,
    // The admin_actions row written with the change; null for an automatic change.
    adminActionId: Id.nullable(),
    // Set only for 'user_suspended'.
    reason: SuspendedReasonSchema.nullable(),
    // Only on an automatic 'user_suspended' for a store signal under 13; an admin's finding is in
    // the action's target.
    under13: z.literal(true).optional(),
  })
  .strict();

/** One more begins another entry. So large, an entry is some 52 KB, and a reader of the log takes 64. */
export const STORES_PER_ENTRY = 1_000;

export const ReplayLogPayloadSchema = z.discriminatedUnion('kind', [
  ModerationReplaySchema,
  // A session that ended before its time, by the hash its token had. `isClosed`: the person asked for it
  // (D-1200).
  z
    .object({
      kind: z.literal('session_ended'),
      tokenHash: z.string().regex(/^[0-9a-f]{64}$/),
      isClosed: z.boolean(),
      // Why, where its device is told: after a restore it has to hear the same (D-1264).
      reason: z.literal('way_in_removed').optional(),
    })
    .strict(),
  // One signed entry of a list of devices; the job reads it from its row (D-1200).
  z
    .object({
      kind: z.literal('device_list'),
      accountId: Id,
      identity: z.string().regex(/^[0-9a-f]{96}$/),
      number: z.int32().min(1),
    })
    .strict(),
  // The stores of browsers that "Log out everywhere" or the end of a session set aside (D-1232). `identity`:
  // the list of devices of then, if there was one.
  z
    .object({
      kind: z.literal('stores_aside'),
      accountId: Id,
      stores: z.array(Id).min(1).max(STORES_PER_ENTRY),
      identity: z
        .string()
        .regex(/^[0-9a-f]{96}$/)
        .nullable(),
      // A fresh start closed them, and not their person (D-1265).
      cause: z.literal('fresh_start').optional(),
    })
    .strict(),
  // Those of them that "This wasn't me" gave back (D-1265).
  z
    .object({
      kind: z.literal('stores_back'),
      accountId: Id,
      stores: z.array(Id).min(1).max(STORES_PER_ENTRY),
    })
    .strict(),
]);

// The item a `media.process.image` job re-encodes.
const MediaTargetSchema = z.discriminatedUnion('target', [
  z.object({ target: z.literal('post_media'), mediaId: Id }).strict(),
  z.object({ target: z.literal('avatar'), userId: Id, uploadId: Id }).strict(),
  z.object({ target: z.literal('message'), messageId: Id }).strict(),
  z.object({ target: z.literal('person_photo'), personId: Id, uploadId: Id }).strict(),
  // A file that has arrived and whose post does not exist yet.
  z.object({ target: z.literal('upload'), uploadId: Id }).strict(),
  ChatMediaSchema,
]);

export const JOB_PAYLOADS = {
  // The dead job's own payload; never parsed or logged.
  'ops.dead': z.unknown(),
  // `values` hold queue names, counts, error class names and ids, never user data.
  'ops.alert': z
    .object({
      kind: OpsAlertKindSchema,
      values: z.record(
        z.string().regex(/^[a-z][a-zA-Z0-9]{0,39}$/),
        z.union([z.string().max(120), z.number(), z.boolean(), z.null()]),
      ),
    })
    .strict(),
  'ops.heartbeat': Empty,
  'backup.check': Empty,
  'db.connections-check': Empty,
  'cost.check': Empty,
  // skipDeferral: D-492.
  'account.delete': z.object({ userId: Id, skipDeferral: z.boolean().default(false) }).strict(),
  'account.export': z.object({ exportId: Id }).strict(),
  'cleanup.retention': z.union([
    z.object({ scope: z.enum(['hourly', 'nightly', 'weekly']) }).strict(),
    // An admin lets the weekly sweep of one place past its brake, up to this many objects.
    z.object({ scope: z.literal('weekly'), allow: SweepAllowanceSchema }).strict(),
  ]),
  'uploads.cleanup': z.discriminatedUnion('scope', [
    z.object({ scope: z.literal('post'), postId: Id, uploadIds: z.array(Id).max(10) }).strict(),
    z.object({ scope: z.literal('avatar'), userId: Id, uploadId: Id }).strict(),
    z.object({ scope: z.literal('person_photo'), personId: Id, uploadId: Id }).strict(),
    z.object({ scope: z.literal('upload'), uploadId: Id }).strict(),
  ]),
  'media.process.image': MediaTargetSchema,
  'notify.email': z.discriminatedUnion('template', [
    z
      .object({
        template: z.literal('signin_method_added'),
        userId: Id,
        provider: z.enum(['email', 'apple', 'google', 'passkey']),
        // Which passkey it is about, as `wayRef` names it: its seven days begin once the email was
        // taken (D-1251).
        passkeyRef: z
          .string()
          .regex(/^[0-9a-f]{32}$/)
          .optional(),
        // The address was new itself when this way was asked for, and so may not take it off (D-1257).
        withoutLink: z.literal(true).optional(),
      })
      .strict(),
    // The code of a sign-in to an address that is taken off the provider's list first (D-1257). It names
    // the challenge, never the address or the code.
    z.object({ template: z.literal('signin_code'), challengeId: Id }).strict(),
    z
      .object({
        template: z.literal('signin_method_removed'),
        userId: Id,
        provider: z.enum(['google', 'passkey']),
      })
      .strict(),
    // Private chats began anew, and the devices that were there are out (D-1208).
    z.object({ template: z.literal('chats_fresh_start'), userId: Id }).strict(),
    // The sealed copy of the private chats was set aside (D-1224).
    z.object({ template: z.literal('chats_copy_aside'), userId: Id }).strict(),
    // A device came back to the private chats with a passkey (D-1236).
    z.object({ template: z.literal('chats_returned'), userId: Id }).strict(),
    z.object({ template: z.literal('deadline_reminder'), notificationId: Id }).strict(),
    z
      .object({
        template: z.literal('deadline_changed'),
        notificationId: Id,
        // The changed fields, for the email's sentences.
        fields: z.array(DeadlineChangeSchema.shape.field).min(1).max(11),
      })
      .strict(),
    z.object({ template: z.literal('government_ends'), notificationId: Id }).strict(),
    z.object({ template: z.literal('account_notice'), notificationId: Id }).strict(),
    z.object({ template: z.literal('admin_alert'), notificationId: Id }).strict(),
    // The decision on a /support request; the money loader sends it when a fixed resolution
    // decides a linked correction-form request (D-957).
    z.object({ template: z.literal('removal_outcome'), requestId: Id }).strict(),
  ]),
  'bundle.poll': Empty,
  'bundle.load': z.object({ bundleId: Id, mode: z.enum(['new', 'approved', 'reload']) }).strict(),
  'bundle.revert': z.object({ bundleId: Id, adminId: Id }).strict(),
  'score.issues': z.discriminatedUnion('scope', [
    z.object({ scope: z.literal('all') }).strict(),
    z.object({ scope: z.literal('offices'), officeIds: z.array(Id).min(1).max(5000) }).strict(),
  ]),
  'db.size-check': Empty,
  'field-reports.export': Empty,
  // `offices` scores those listed in offices_to_score, never in the payload: the stately queue drops a
  // second send, and with it a list it carried (D-1140).
  'score.offices': z.discriminatedUnion('scope', [
    z
      .object({
        scope: z.literal('all'),
        reason: z.enum(['nightly', 'bundle', 'revert', 'manual']),
      })
      .strict(),
    z.object({ scope: z.literal('offices'), reason: z.literal('bundle') }).strict(),
  ]),
  'places.overlaps': Empty,
  'zip-shares.load': Empty,
  'bundle.keep': Empty,
  'tiles.prewarm': z.object({ reason: z.enum(['score', 'manual']) }).strict(),
  'notify.event': NotifyEventSchema,
  'notify.push': NotifyPushSchema,
  'notify.push-receipts': z
    .object({
      ticketRowIds: z.array(Id).min(1).max(1000),
      attempt: z.union([z.literal(1), z.literal(2)]),
    })
    .strict(),
  'notify.deadlines': Empty,
  'media.process.video': MediaProcessVideoPayloadSchema,
  'moderate.text': ModerateTextPayloadSchema,
  'moderate.release': ModerateReleasePayloadSchema,
  'moderate.photo': ModeratePhotoPayloadSchema,
  'moderate.sweep': ModerateSweepPayloadSchema,
  'legal.hold': LegalHoldPayloadSchema,
  'legal.destroy': LegalDestroyPayloadSchema,
  'reports.sla': ReportsSlaPayloadSchema,
  'ai.ledger-sync': AiLedgerSyncPayloadSchema,
  'replay.log': ReplayLogPayloadSchema,
  'suggestions.build': Empty,
  'affinity.decay': Empty,
  'ml.export': Empty,
  'models.poll': Empty,
  'partitions.ensure': Empty,
  'filings.poll': Empty,
  // approved: the bundle's load was approved by an admin, so the new-candidacy hold is skipped.
  'filings.match': z.object({ bundleId: Id, approved: z.boolean() }).strict(),
  'sitemap.build': Empty,
  'money.poll': Empty,
  'money.load': z.object({ bundleId: Id, mode: z.enum(['new', 'approved', 'reload']) }).strict(),
  'record-reports.export': Empty,
  'record-overrides.export': Empty,
  'record-reports.sla': Empty,
  'data-ops.ingest': Empty,
  // An owner upload that E-ADM-67 completed, by its id.
  'data-ops.save-copy': z.object({ uploadId: Id }).strict(),
  'data-ops.digest': Empty,
  'data-engine.sync': Empty,
  'records.poll': Empty,
  'records.load': z.object({ bundleId: Id, mode: z.enum(['new', 'approved', 'reload']) }).strict(),
  // A notice run E-RADM-12 started: the private list's run id, and the body of a go-live run.
  'record-notices.send': z
    .object({
      runId: Id,
      kind: z.enum(['body_go_live', 'committee_listed']),
      listRunId: z.string().regex(/^\d{8}T\d{6}Z$/),
      bodyKey: z
        .string()
        .regex(/^[a-z0-9:_-]{1,80}$/)
        .nullable(), // body_go_live only
    })
    .strict(),
  'rooms.sweep-joins': Empty,
  'rooms.reconcile': Empty,
  'activity.read': Empty,
  'notify.walk': NotifyWalkSchema,
  /** An account whose messages the others see no more, or see again. */
  'rooms.refresh-author': z.object({ userId: Id }).strict(),
  'rooms.fill': Empty,
  'media.process.file': ChatMediaSchema,
  'keylog.run': Empty,
} as const satisfies Record<JobName, z.ZodType>;

export type JobPayload<N extends JobName> = z.infer<(typeof JOB_PAYLOADS)[N]>;
