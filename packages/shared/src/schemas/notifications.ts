import { z } from 'zod';
import { AccountNoticeKindSchema, DeadlineChangeSchema } from '../jobs.ts';
import { CandidacyNewsSchema } from '../notifications/candidacy-news.ts';
import { PersonSummarySchema } from './civic.ts';
import { InstantSchema, MediaVariantSchema } from './common.ts';
import { DiscussionSubjectSchema } from './discussions.ts';
import { UserSummarySchema } from './users.ts';
import { VoteBasisSchema } from './vote-basis.ts';

// The shapes and request schemas of the `notifications` area. Response keys are always present;
// request schemas drop unknown keys.

/** `notifications.type`, in the stored order. */
export const NotificationTypeSchema = z
  .enum([
    'like',
    'comment',
    'reply',
    'repost',
    'follow',
    'tag',
    'help_offer',
    'new_filing',
    'public_declaration',
    'claim_prompt',
    'deadline_reminder',
    'deadline_changed',
    'claim_decision',
    'report_outcome',
    'account_notice',
    'admin_alert',
    'new_registration',
    'new_vote',
    'new_money',
    'government_ends',
    'result_certified',
    'holder_changed',
    'candidacy_changed',
    'new_chat',
    'group_invited',
    'discussion_added',
    'room_reply',
  ])
  .meta({ id: 'NotificationType' });

export type NotificationType = z.infer<typeof NotificationTypeSchema>;

/** A post an Activity row is about (D-471: the thumbnail is the first finished photo's 320-wide JPEG). */
export const ActivityPostRefSchema = z
  .object({
    id: z.uuid(),
    kind: z.enum(['post', 'repost', 'office_share', 'share']),
    thumb: MediaVariantSchema.nullable(),
  })
  .meta({ id: 'ActivityPostRef' });

export type ActivityPostRef = z.infer<typeof ActivityPostRefSchema>;

/** A comment an Activity row is about, with its first 140 code points. */
export const ActivityCommentRefSchema = z
  .object({ id: z.uuid(), postId: z.uuid(), excerpt: z.string() })
  .meta({ id: 'ActivityCommentRef' });

export type ActivityCommentRef = z.infer<typeof ActivityCommentRefSchema>;

/** An office an Activity row is about, with the type that names its tile's glyph. */
export const ActivityOfficeRefSchema = z
  .object({
    id: z.uuid(),
    slug: z.string(),
    title: z.string(),
    jurisdictionName: z.string(),
    officeTypeId: z.string(),
  })
  .meta({ id: 'ActivityOfficeRef' });

export type ActivityOfficeRef = z.infer<typeof ActivityOfficeRefSchema>;

/** The room an Activity row is about: a group has a `name`, a discussion the public record it is about. */
export const ActivityRoomRefSchema = z
  .object({
    id: z.uuid(),
    kind: z.enum(['group', 'discussion']),
    name: z.string().nullable(),
    subject: DiscussionSubjectSchema.nullable(),
  })
  .meta({ id: 'ActivityRoomRef' });

export type ActivityRoomRef = z.infer<typeof ActivityRoomRefSchema>;

/** The part every Activity row has: the group's head, its read and pinned state and its actors. */
export const NotificationCommonSchema = z.object({
  id: z.uuid(),
  createdAt: InstantSchema,
  read: z.boolean(),
  pinned: z.boolean(),
  count: z.number().int().min(1),
  actors: z.array(UserSummarySchema).max(3),
  actorCount: z.number().int().min(0),
});

const DAYS_LEFT_MAX = 30;

// The headline vote of a `new_vote` row: the measure's official number and title, the holder's
// option, whether the record names it (D-1138), and the roll call's official link (D-948).
const NotificationVoteSchema = z.object({
  measureNumber: z.string(),
  measureTitle: z.string(),
  option: z.string(),
  voteBasis: VoteBasisSchema,
  itemUrl: z.string(),
});

/**
 * One row of the Activity list: a group of notifications, by type. `admin_alert` has no variant: the
 * list never shows it (D-801).
 */
export const NotificationViewSchema = z
  .discriminatedUnion('type', [
    NotificationCommonSchema.extend({ type: z.literal('like'), post: ActivityPostRefSchema }),
    NotificationCommonSchema.extend({
      type: z.literal('comment'),
      post: ActivityPostRefSchema,
      comment: ActivityCommentRefSchema,
    }),
    NotificationCommonSchema.extend({
      type: z.literal('reply'),
      post: ActivityPostRefSchema,
      comment: ActivityCommentRefSchema,
      parentCommentId: z.uuid(),
    }),
    NotificationCommonSchema.extend({ type: z.literal('repost'), post: ActivityPostRefSchema }),
    NotificationCommonSchema.extend({ type: z.literal('follow') }),
    NotificationCommonSchema.extend({ type: z.literal('tag'), post: ActivityPostRefSchema }),
    NotificationCommonSchema.extend({ type: z.literal('help_offer') }),
    NotificationCommonSchema.extend({
      type: z.literal('new_filing'),
      office: ActivityOfficeRefSchema,
      person: PersonSummarySchema,
      candidacyId: z.uuid(),
      electionDate: z.iso.date().nullable(),
    }),
    NotificationCommonSchema.extend({
      type: z.literal('public_declaration'),
      office: ActivityOfficeRefSchema,
      declarationId: z.uuid(),
    }),
    NotificationCommonSchema.extend({
      type: z.literal('claim_prompt'),
      office: ActivityOfficeRefSchema,
      person: PersonSummarySchema,
      candidacyId: z.uuid(),
    }),
    NotificationCommonSchema.extend({
      type: z.literal('deadline_reminder'),
      office: ActivityOfficeRefSchema,
      electionId: z.uuid(),
      declarationId: z.uuid().nullable(),
      days: z.number().int().min(0).max(DAYS_LEFT_MAX),
      closesOn: z.iso.date(),
      closesTime: z
        .string()
        .regex(/^\d{2}:\d{2}$/)
        .nullable(),
      timezone: z.string().nullable(),
    }),
    // A stored `deadline_reminder` whose day the sources differ on now: no day is sent.
    NotificationCommonSchema.extend({
      type: z.literal('deadline_unsettled'),
      office: ActivityOfficeRefSchema,
      electionId: z.uuid(),
      declarationId: z.uuid().nullable(),
    }),
    NotificationCommonSchema.extend({
      type: z.literal('deadline_changed'),
      office: ActivityOfficeRefSchema,
      electionId: z.uuid().nullable(),
      declarationId: z.uuid(),
      changedFields: z.array(DeadlineChangeSchema.shape.field),
    }),
    NotificationCommonSchema.extend({
      type: z.literal('claim_decision'),
      person: PersonSummarySchema,
      claimId: z.uuid(),
      decision: z.enum(['approved', 'rejected', 'revoked']),
    }),
    NotificationCommonSchema.extend({
      type: z.literal('report_outcome'),
      reportId: z.uuid(),
      outcome: z.enum(['actioned', 'dismissed']),
    }),
    NotificationCommonSchema.extend({
      type: z.literal('account_notice'),
      notice: AccountNoticeKindSchema,
      subjectType: z.enum(['user', 'post', 'comment', 'declaration', 'export', 'person', 'room']),
      subjectId: z.uuid(),
      // Where a message was removed; null for everything else, and where the place may not be named.
      // A union, because the generator would make the shared shape itself nullable.
      room: z.union([ActivityRoomRefSchema, z.null()]),
    }),
    NotificationCommonSchema.extend({
      type: z.literal('new_registration'),
      office: ActivityOfficeRefSchema,
      person: PersonSummarySchema,
      candidacyId: z.uuid(),
      electionDate: z.iso.date().nullable(),
    }),
    // What a list now states of a candidacy that was already known; it is listed only while it holds.
    NotificationCommonSchema.extend({
      type: z.literal('candidacy_changed'),
      office: ActivityOfficeRefSchema,
      person: PersonSummarySchema,
      candidacyId: z.uuid(),
      news: CandidacyNewsSchema,
      electionDate: z.iso.date().nullable(),
    }),
    // `vote` is null when the headline vote was held after the row was written: the row shows the
    // count only (D-414 rule 11).
    NotificationCommonSchema.extend({
      type: z.literal('new_vote'),
      office: ActivityOfficeRefSchema,
      person: PersonSummarySchema,
      voteDate: z.iso.date(),
      rollCallCount: z.number().int().min(1),
      issueIds: z.array(z.string()),
      vote: NotificationVoteSchema.nullable(),
    }),
    // The values are read when the row is listed, under the funding page's visibility: a later
    // hold or the switch turned off nulls them.
    NotificationCommonSchema.extend({
      type: z.literal('new_money'),
      office: ActivityOfficeRefSchema,
      person: PersonSummarySchema,
      scope: z.string().regex(/^(federal|[A-Z]{2}(-[A-Z0-9]{2,8})?)$/),
      cycle: z.number().int().min(1976).max(2100),
      totalReceiptsCents: z.number().int().nullable(),
      /** The last day the total covers; null alone where the reports state none. */
      asOf: z.iso.date().nullable(),
      /**
       * What the reports before the newest one add up to and the last day they cover; null where the
       * reports on file do not add up to the total, and where they add up to no less than it.
       */
      before: z.object({ totalReceiptsCents: z.number().int(), asOf: z.iso.date() }).nullable(),
      sourceUrl: z.string().nullable(),
    }),
    // The day and its source are read when the row is listed. Without both the row is left out, so
    // neither is ever null.
    NotificationCommonSchema.extend({
      type: z.literal('government_ends'),
      office: ActivityOfficeRefSchema,
      declarationId: z.uuid(),
      endsOn: z.iso.date(),
      timezone: z.string().nullable(),
      sourceUrl: z.string(),
    }),
    // That the results of one election day are certified. Votes and winners are on the office page.
    // Above 1, `officeCount` makes this row and the next stand for the news of so many followed
    // offices, and the office named is the newest of them. `person` is somebody the viewer follows who
    // was in the race; null with none, and in a row for many offices.
    NotificationCommonSchema.extend({
      type: z.literal('result_certified'),
      office: ActivityOfficeRefSchema,
      person: PersonSummarySchema.nullable(),
      electionDate: z.iso.date(),
      officeCount: z.number().int().min(1),
      sourceUrl: z.string().nullable(),
    }),
    // `since` and its source are read when the row is listed; `moreCount` is how many others took a
    // seat of the same office with this person.
    NotificationCommonSchema.extend({
      type: z.literal('holder_changed'),
      office: ActivityOfficeRefSchema,
      person: PersonSummarySchema,
      since: z.iso.date().nullable(),
      moreCount: z.number().int().min(0),
      officeCount: z.number().int().min(1),
      sourceUrl: z.string().nullable(),
    }),
    // The rows about chats hold no word of a message. Reading the chat marks them read.
    // `new_chat`: somebody wrote to the viewer for the first time, or accepted their request.
    NotificationCommonSchema.extend({ type: z.literal('new_chat'), conversationId: z.uuid() }),
    // `groupName` is the name the group had when the invitation was sent.
    NotificationCommonSchema.extend({
      type: z.literal('group_invited'),
      invitationId: z.uuid(),
      groupName: z.string(),
    }),
    // The discussions that came with the follows of one day and that the viewer is still in: `room` is
    // the newest of them.
    NotificationCommonSchema.extend({
      type: z.literal('discussion_added'),
      room: ActivityRoomRefSchema,
      discussionCount: z.number().int().min(1),
    }),
    // Answers to the viewer in one room and day: the message is the newest, `position` its place.
    NotificationCommonSchema.extend({
      type: z.literal('room_reply'),
      room: ActivityRoomRefSchema,
      messageId: z.uuid(),
      position: z.number().int().min(1),
    }),
  ])
  .meta({ id: 'NotificationView' });

export type NotificationView = z.infer<typeof NotificationViewSchema>;

const PINNED_MAX = 5;

/** A page of Activity; `pinned` holds the unread pinned groups on the first page only (E-NOTIF-01). */
export const NotificationsPageSchema = z
  .object({
    items: z.array(NotificationViewSchema),
    nextCursor: z.string().nullable(),
    pinned: z.array(NotificationViewSchema).max(PINNED_MAX),
  })
  .meta({ id: 'NotificationsPage' });

export type NotificationsPage = z.infer<typeof NotificationsPageSchema>;

/** The query of `GET /v1/notifications` (E-NOTIF-01). */
export const ListNotificationsQuerySchema = z
  .object({
    cursor: z.string().min(1).max(512).optional(),
    limit: z.coerce.number().int().min(1).max(50).default(20),
  })
  .meta({ id: 'ListNotificationsQuery' });

export type ListNotificationsQuery = z.infer<typeof ListNotificationsQuerySchema>;

/**
 * The body of `POST /v1/notifications/read` (E-NOTIF-02): exactly one of `upTo` and `ids`. One object
 * with a refinement, because a union of two objects would accept both keys by dropping one.
 */
export const MarkNotificationsReadBodySchema = z
  .object({
    upTo: z.uuid().optional(),
    ids: z.array(z.uuid()).min(1).max(50).optional(),
  })
  .superRefine((body, ctx) => {
    const hasUpTo = body.upTo !== undefined;
    const hasIds = body.ids !== undefined;
    if (hasUpTo && hasIds) {
      ctx.addIssue({
        code: 'custom',
        path: ['upTo'],
        params: { code: 'not_allowed' },
        message: 'Send upTo or ids, not both.',
      });
    } else if (!hasUpTo && !hasIds) {
      ctx.addIssue({
        code: 'custom',
        path: ['upTo'],
        params: { code: 'required' },
        message: 'Send upTo or ids.',
      });
    }
  })
  .meta({ id: 'MarkNotificationsReadBody' });

export type MarkNotificationsReadBody = z.infer<typeof MarkNotificationsReadBodySchema>;

/** The answer of E-NOTIF-02: the viewer's unread count, capped at 1,000. */
export const MarkNotificationsReadResponseSchema = z
  .object({ unread: z.number().int().min(0).max(1000) })
  .meta({ id: 'MarkNotificationsReadResponse' });

export type MarkNotificationsReadResponse = z.infer<typeof MarkNotificationsReadResponseSchema>;

/**
 * The signature headers of `POST /v1/webhooks/resend` (E-NOTIF-03). Each is optional here: a missing
 * one fails the signature check; one present that breaks its pattern is an invalid request.
 */
export const ReceiveResendWebhookHeadersSchema = z
  .object({
    'svix-id': z.string().min(1).max(100).optional(),
    'svix-timestamp': z
      .string()
      .regex(/^\d{1,12}$/)
      .optional(),
    'svix-signature': z.string().min(1).max(1000).optional(),
  })
  .meta({ id: 'ReceiveResendWebhookHeaders' });

export type ReceiveResendWebhookHeaders = z.infer<typeof ReceiveResendWebhookHeadersSchema>;

/** The body of E-NOTIF-03; only the recipient addresses of `data` and the kind of its bounce are kept. */
export const ReceiveResendWebhookBodySchema = z
  .object({
    type: z.string().min(1).max(64),
    data: z.object({
      to: z.array(z.string().max(254)).min(1).max(50).optional(),
      bounce: z
        .object({ type: z.string().max(64).optional(), subType: z.string().max(64).optional() })
        .optional(),
    }),
  })
  .meta({ id: 'ReceiveResendWebhookBody' });

export type ReceiveResendWebhookBody = z.infer<typeof ReceiveResendWebhookBodySchema>;

/** The answer of E-NOTIF-03: empty. */
export const ReceiveResendWebhookResponseSchema = z
  .object({})
  .meta({ id: 'ReceiveResendWebhookResponse' });

export type ReceiveResendWebhookResponse = z.infer<typeof ReceiveResendWebhookResponseSchema>;
