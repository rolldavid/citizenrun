import type { SlideDesign } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  real,
  smallint,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { users } from './accounts.ts';
import { elections, offices } from './civic.ts';
import { candidacies, people } from './people.ts';

/**
 * Every upload key the API issued: who may attach it, to what, and whether its object still
 * exists (T-uploads, D-064, D-248).
 */
export const uploads = pgTable(
  'uploads',
  {
    id: uuid('id').primaryKey(),
    userId: uuid('user_id').notNull(),
    key: text('key').notNull(),
    kind: text('kind').notNull(),
    purpose: text('purpose').notNull(),
    platform: text('platform').notNull(),
    contentType: text('content_type').notNull(),
    maxBytes: bigint('max_bytes', { mode: 'number' }).notNull(),
    declaredBytes: bigint('declared_bytes', { mode: 'number' }).notNull(),
    bytes: bigint('bytes', { mode: 'number' }),
    sha256: text('sha256'),
    consumedAt: timestamp('consumed_at', { withTimezone: true, mode: 'date' }),
    objectDeletedAt: timestamp('object_deleted_at', { withTimezone: true, mode: 'date' }),
    // Its owner threw it away before it was used: its files go at once and nothing can use it.
    discardedAt: timestamp('discarded_at', { withTimezone: true, mode: 'date' }),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'uploads_user_id_fkey',
      columns: [table.userId],
      foreignColumns: [users.id],
    }).onDelete('cascade'),
    unique('uploads_key_key').on(table.key),
    check('uploads_kind_check', sql`${table.kind} in ('photo', 'video', 'file')`),
    check(
      'uploads_purpose_check',
      sql`${table.purpose} in ('avatar', 'post', 'message', 'person_photo', 'chat')`,
    ),
    check('uploads_platform_check', sql`${table.platform} in ('ios', 'android', 'web')`),
    check(
      'uploads_content_type_check',
      sql`${table.contentType} in ('image/jpeg', 'image/png', 'image/webp', 'video/mp4', 'video/quicktime', 'video/webm',
    'application/pdf', 'text/plain', 'text/csv',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation')`,
    ),
    check('uploads_sha256_check', sql`${table.sha256} ~ '^[0-9a-f]{64}$'`),
    index('uploads_user').on(table.userId, table.id),
    index('uploads_unconsumed')
      .on(table.createdAt)
      .where(sql`${table.consumedAt} is null and ${table.objectDeletedAt} is null`),
  ],
);

export type UploadRow = typeof uploads.$inferSelect;
export type NewUploadRow = typeof uploads.$inferInsert;

/**
 * The check and conversion of a post's file before the post exists. `post_id` is the id the app will
 * use, so no foreign key; `media_id` becomes the medium's id, so the files already stand at its keys.
 * `waiting` for the job, `running` under one `claim` that renews `beat_at`, `clean` with everything a
 * passed medium records, or `left` to the job that runs after the post was made.
 */
export const earlyMedia = pgTable(
  'early_media',
  {
    uploadId: uuid('upload_id').primaryKey(),
    postId: uuid('post_id').notNull(),
    mediaId: uuid('media_id').notNull(),
    status: text('status').notNull().default('waiting'),
    claim: uuid('claim'),
    beatAt: timestamp('beat_at', { withTimezone: true, mode: 'date' }),
    width: integer('width'),
    height: integer('height'),
    durationMs: integer('duration_ms'),
    blurhash: text('blurhash'),
    nsfwScore: real('nsfw_score'),
    nsflScore: real('nsfl_score'),
    originalSha256: text('original_sha256'),
    sha256: text('sha256'),
    dhash: bigint('dhash', { mode: 'bigint' }),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'early_media_upload_id_fkey',
      columns: [table.uploadId],
      foreignColumns: [uploads.id],
    }).onDelete('cascade'),
    unique('early_media_media_id_key').on(table.mediaId),
    check(
      'early_media_status_check',
      sql`${table.status} in ('waiting', 'running', 'clean', 'left')`,
    ),
    check(
      'early_media_clean_check',
      sql`${table.status} <> 'clean' or (${table.width} is not null and ${table.height} is not null and ${table.blurhash} is not null and ${table.nsfwScore} is not null and ${table.nsflScore} is not null and ${table.originalSha256} is not null and ${table.sha256} is not null and ${table.dhash} is not null)`,
    ),
  ],
);

export type EarlyMediaRow = typeof earlyMedia.$inferSelect;

/**
 * A user following a user, a person or an office (T-follows). `target_id` has no foreign key:
 * civic targets are never deleted, and the deletion job removes the follows of a deleted user.
 */
export const follows = pgTable(
  'follows',
  {
    followerId: uuid('follower_id').notNull(),
    targetType: text('target_type').notNull(),
    targetId: uuid('target_id').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({
      name: 'follows_pkey',
      columns: [table.followerId, table.targetType, table.targetId],
    }),
    foreignKey({
      name: 'follows_follower_id_fkey',
      columns: [table.followerId],
      foreignColumns: [users.id],
    }).onDelete('cascade'),
    check('follows_target_type_check', sql`${table.targetType} in ('user', 'person', 'office')`),
    check(
      'follows_not_self_check',
      sql`${table.targetType} <> 'user' or ${table.targetId} <> ${table.followerId}`,
    ),
    index('follows_target').on(
      table.targetType,
      table.targetId,
      table.createdAt.desc().nullsFirst(),
      table.followerId,
    ),
    index('follows_follower').on(table.followerId, table.createdAt.desc().nullsFirst()),
  ],
);

export type FollowRow = typeof follows.$inferSelect;
export type NewFollowRow = typeof follows.$inferInsert;

/** Offices a user saved quietly; private to the user (T-bookmarks). */
export const bookmarks = pgTable(
  'bookmarks',
  {
    userId: uuid('user_id').notNull(),
    officeId: uuid('office_id').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ name: 'bookmarks_pkey', columns: [table.userId, table.officeId] }),
    foreignKey({
      name: 'bookmarks_user_id_fkey',
      columns: [table.userId],
      foreignColumns: [users.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'bookmarks_office_id_fkey',
      columns: [table.officeId],
      foreignColumns: [offices.id],
    }).onDelete('cascade'),
    index('bookmarks_user').on(table.userId, table.createdAt.desc().nullsFirst()),
    index('bookmarks_office').on(table.officeId),
  ],
);

export type BookmarkRow = typeof bookmarks.$inferSelect;
export type NewBookmarkRow = typeof bookmarks.$inferInsert;

/**
 * A user's "I'm running for this office", private or public, with its run-plan progress
 * (T-declarations). One open row per user and office; a withdrawal sets `ended_at` and keeps the
 * row. `plan_state` is validated with zod when written (A15) and never holds typed form text.
 */
export const declarations = pgTable(
  'declarations',
  {
    id: uuid('id').primaryKey(),
    userId: uuid('user_id').notNull(),
    officeId: uuid('office_id').notNull(),
    electionId: uuid('election_id'),
    candidacyId: uuid('candidacy_id'),
    isPublic: boolean('is_public').notNull().default(false),
    ballotLine: text('ballot_line'),
    planState: jsonb('plan_state').$type<Record<string, unknown>>().notNull().default({}),
    nameInAlerts: boolean('name_in_alerts').notNull().default(false),
    announcedAt: timestamp('announced_at', { withTimezone: true, mode: 'date' }),
    hiddenAt: timestamp('hidden_at', { withTimezone: true, mode: 'date' }),
    endedAt: timestamp('ended_at', { withTimezone: true, mode: 'date' }),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'declarations_user_id_fkey',
      columns: [table.userId],
      foreignColumns: [users.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'declarations_office_id_fkey',
      columns: [table.officeId],
      foreignColumns: [offices.id],
    }),
    foreignKey({
      name: 'declarations_election_id_fkey',
      columns: [table.electionId],
      foreignColumns: [elections.id],
    }),
    foreignKey({
      name: 'declarations_candidacy_id_fkey',
      columns: [table.candidacyId],
      foreignColumns: [candidacies.id],
    }),
    check(
      'declarations_ballot_line_check',
      sql`${table.ballotLine} ~ '^(party:[a-z][a-z0-9_]{0,39}|independent|write_in)$'`,
    ),
    uniqueIndex('declarations_one_open')
      .on(table.userId, table.officeId)
      .where(sql`${table.endedAt} is null`),
    index('declarations_user').on(table.userId, table.id.desc().nullsFirst()),
    index('declarations_office_public')
      .on(table.officeId)
      .where(sql`${table.isPublic} and ${table.endedAt} is null and ${table.hiddenAt} is null`),
    index('declarations_office')
      .on(table.officeId)
      .where(sql`${table.endedAt} is null`),
    index('declarations_election')
      .on(table.electionId)
      .where(sql`${table.endedAt} is null`),
    index('declarations_candidacy')
      .on(table.candidacyId)
      .where(sql`${table.candidacyId} is not null`),
  ],
);

export type DeclarationRow = typeof declarations.$inferSelect;
export type NewDeclarationRow = typeof declarations.$inferInsert;

/**
 * A report of a wrong value on an office page, with an optional source link that is never
 * fetched (T-field_reports). The reporter's column is cleared when the account is deleted.
 */
export const fieldReports = pgTable(
  'field_reports',
  {
    id: uuid('id').primaryKey(),
    userId: uuid('user_id'),
    officeId: uuid('office_id').notNull(),
    field: text('field'),
    message: text('message'),
    sourceUrl: text('source_url'),
    status: text('status').notNull().default('open'),
    exportedAt: timestamp('exported_at', { withTimezone: true, mode: 'date' }),
    decidedBy: uuid('decided_by'),
    decidedAt: timestamp('decided_at', { withTimezone: true, mode: 'date' }),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'field_reports_user_id_fkey',
      columns: [table.userId],
      foreignColumns: [users.id],
    }).onDelete('set null'),
    foreignKey({
      name: 'field_reports_office_id_fkey',
      columns: [table.officeId],
      foreignColumns: [offices.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'field_reports_decided_by_fkey',
      columns: [table.decidedBy],
      foreignColumns: [users.id],
    }).onDelete('set null'),
    check('field_reports_status_check', sql`${table.status} in ('open', 'fixed', 'rejected')`),
    check('field_reports_source_url_check', sql`${table.sourceUrl} like 'https://%'`),
    index('field_reports_queue')
      .on(table.id)
      .where(sql`${table.status} = 'open'`),
    index('field_reports_office').on(table.officeId),
    index('field_reports_user').on(table.userId, table.id),
    index('field_reports_decided')
      .on(table.decidedAt)
      .where(sql`${table.decidedAt} is not null`),
  ],
);

export type FieldReportRow = typeof fieldReports.$inferSelect;
export type NewFieldReportRow = typeof fieldReports.$inferInsert;

/**
 * Posts, reposts, shared office cards and shares (T-posts). The three ranked counters count only actions
 * by accounts more than 7 days old when they acted; the API never returns them.
 */
export const posts = pgTable(
  'posts',
  {
    id: uuid('id').primaryKey(),
    authorId: uuid('author_id').notNull(),
    kind: text('kind').notNull().default('post'),
    repostOf: uuid('repost_of'),
    sharedOfficeId: uuid('shared_office_id'),
    // What a `share` names (D-1160). The digest is of the fact as it was shared, never the fact itself.
    shareType: text('share_type'),
    shareKey: text('share_key'),
    sharePersonId: uuid('share_person_id'),
    shareOfficeId: uuid('share_office_id'),
    shareDigest: text('share_digest'),
    caption: text('caption'),
    status: text('status').notNull().default('processing'),
    aiScreenStatus: text('ai_screen_status'),
    likeCount: integer('like_count').notNull().default(0),
    commentCount: integer('comment_count').notNull().default(0),
    repostCount: integer('repost_count').notNull().default(0),
    rankedLikeCount: integer('ranked_like_count').notNull().default(0),
    rankedCommentCount: integer('ranked_comment_count').notNull().default(0),
    rankedRepostCount: integer('ranked_repost_count').notNull().default(0),
    removedAt: timestamp('removed_at', { withTimezone: true, mode: 'date' }),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'posts_author_id_fkey',
      columns: [table.authorId],
      foreignColumns: [users.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'posts_repost_of_fkey',
      columns: [table.repostOf],
      foreignColumns: [table.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'posts_shared_office_id_fkey',
      columns: [table.sharedOfficeId],
      foreignColumns: [offices.id],
    }),
    foreignKey({
      name: 'posts_share_person_id_fkey',
      columns: [table.sharePersonId],
      foreignColumns: [people.id],
    }),
    foreignKey({
      name: 'posts_share_office_id_fkey',
      columns: [table.shareOfficeId],
      foreignColumns: [offices.id],
    }),
    check('posts_kind_check', sql`${table.kind} in ('post', 'repost', 'share')`),
    check(
      'posts_status_check',
      sql`${table.status} in ('processing', 'held', 'live', 'removed', 'failed')`,
    ),
    check(
      'posts_ai_screen_status_check',
      sql`${table.aiScreenStatus} in ('ok', 'refused', 'error', 'budget')`,
    ),
    check(
      'posts_repost_target_check',
      sql`${table.kind} in ('post', 'share') or ${table.repostOf} is not null or ${table.sharedOfficeId} is not null`,
    ),
    check(
      'posts_share_type_check',
      sql`${table.shareType} in ('person', 'vote', 'money', 'result')`,
    ),
    check('posts_share_key_check', sql`char_length(${table.shareKey}) between 1 and 300`),
    check('posts_share_digest_check', sql`${table.shareDigest} ~ '^[0-9a-f]{64}$'`),
    // One way only: a held report's row is emptied to `post` by code that does not know these columns.
    check(
      'posts_share_target_check',
      sql`${table.kind} <> 'share' or (${table.shareType} is not null and ${table.shareKey} is not null
    and ${table.shareDigest} is not null
    and case when ${table.shareType} = 'result' then ${table.shareOfficeId} is not null
             else ${table.sharePersonId} is not null end)`,
    ),
    check(
      'posts_counts_check',
      sql`${table.likeCount} >= 0 and ${table.commentCount} >= 0 and ${table.repostCount} >= 0`,
    ),
    check(
      'posts_ranked_counts_check',
      sql`${table.rankedLikeCount} between 0 and ${table.likeCount}
    and ${table.rankedCommentCount} between 0 and ${table.commentCount}
    and ${table.rankedRepostCount} between 0 and ${table.repostCount}`,
    ),
    uniqueIndex('posts_one_repost')
      .on(table.authorId, table.repostOf)
      .where(sql`${table.repostOf} is not null`),
    uniqueIndex('posts_one_share')
      .on(table.authorId, table.sharedOfficeId)
      .where(sql`${table.sharedOfficeId} is not null`),
    uniqueIndex('posts_one_shared_thing')
      .on(table.authorId, table.shareType, table.shareKey)
      .where(sql`${table.shareType} is not null`),
    index('posts_author').on(table.authorId, table.id.desc().nullsFirst()),
    index('posts_repost_of')
      .on(table.repostOf)
      .where(sql`${table.repostOf} is not null`),
    index('posts_shared_office')
      .on(table.sharedOfficeId)
      .where(sql`${table.sharedOfficeId} is not null`),
    index('posts_processing')
      .on(table.id)
      .where(sql`${table.status} = 'processing'`),
    index('posts_removed')
      .on(table.removedAt)
      .where(sql`${table.status} = 'removed'`),
  ],
);

export type PostRow = typeof posts.$inferSelect;
export type NewPostRow = typeof posts.$inferInsert;

/**
 * The photos (up to ten) or the one video of a post (T-post_media). The object keys are set when
 * the row is inserted, before the objects exist. `dhash` is the 64-bit difference hash as a
 * signed integer, read as a JavaScript bigint.
 */
export const postMedia = pgTable(
  'post_media',
  {
    id: uuid('id').primaryKey(),
    postId: uuid('post_id').notNull(),
    uploadId: uuid('upload_id'),
    position: smallint('position').notNull(),
    kind: text('kind').notNull(),
    objectKey: text('object_key').notNull(),
    thumbKey: text('thumb_key'),
    posterKey: text('poster_key'),
    width: integer('width'),
    height: integer('height'),
    durationMs: integer('duration_ms'),
    blurhash: text('blurhash'),
    nsfwScore: real('nsfw_score'),
    nsflScore: real('nsfl_score'),
    originalSha256: text('original_sha256'),
    sha256: text('sha256'),
    dhash: bigint('dhash', { mode: 'bigint' }),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
    // The words a person put on the image, and how; null for a photo or video that carries none.
    slide: jsonb('slide').$type<SlideDesign>(),
  },
  (table) => [
    foreignKey({
      name: 'post_media_post_id_fkey',
      columns: [table.postId],
      foreignColumns: [posts.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'post_media_upload_id_fkey',
      columns: [table.uploadId],
      foreignColumns: [uploads.id],
    }).onDelete('set null'),
    unique('post_media_position_key').on(table.postId, table.position),
    check('post_media_kind_check', sql`${table.kind} in ('image', 'video')`),
    check('post_media_position_check', sql`${table.position} between 0 and 9`),
    check(
      'post_media_slide_check',
      sql`${table.slide} is null or (${table.kind} = 'image' and jsonb_typeof(${table.slide}) = 'object')`,
    ),
    index('post_media_upload')
      .on(table.uploadId)
      .where(sql`${table.uploadId} is not null`),
  ],
);

export type PostMediaRow = typeof postMedia.$inferSelect;
export type NewPostMediaRow = typeof postMedia.$inferInsert;

/** The offices, people and users a post tags (T-post_tags). `target_id` has no foreign key. */
export const postTags = pgTable(
  'post_tags',
  {
    postId: uuid('post_id').notNull(),
    targetType: text('target_type').notNull(),
    targetId: uuid('target_id').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({
      name: 'post_tags_pkey',
      columns: [table.postId, table.targetType, table.targetId],
    }),
    foreignKey({
      name: 'post_tags_post_id_fkey',
      columns: [table.postId],
      foreignColumns: [posts.id],
    }).onDelete('cascade'),
    check('post_tags_target_type_check', sql`${table.targetType} in ('person', 'office', 'user')`),
    index('post_tags_target').on(
      table.targetType,
      table.targetId,
      table.postId.desc().nullsFirst(),
    ),
  ],
);

export type PostTagRow = typeof postTags.$inferSelect;
export type NewPostTagRow = typeof postTags.$inferInsert;

/** Who liked which post (T-likes). A like on a repost is stored against the original. */
export const likes = pgTable(
  'likes',
  {
    userId: uuid('user_id').notNull(),
    postId: uuid('post_id').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ name: 'likes_pkey', columns: [table.userId, table.postId] }),
    foreignKey({
      name: 'likes_user_id_fkey',
      columns: [table.userId],
      foreignColumns: [users.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'likes_post_id_fkey',
      columns: [table.postId],
      foreignColumns: [posts.id],
    }).onDelete('cascade'),
    index('likes_post').on(table.postId),
    index('likes_user').on(table.userId, table.createdAt.desc().nullsFirst()),
  ],
);

export type LikeRow = typeof likes.$inferSelect;
export type NewLikeRow = typeof likes.$inferInsert;

/**
 * Comments with one level of replies (T-comments). A `pending` comment is visible to its author
 * only until its screening verdict; a removed comment keeps no timer (D-434).
 */
export const comments = pgTable(
  'comments',
  {
    id: uuid('id').primaryKey(),
    postId: uuid('post_id').notNull(),
    authorId: uuid('author_id').notNull(),
    parentId: uuid('parent_id'),
    body: text('body').notNull(),
    status: text('status').notNull().default('live'),
    aiScreenStatus: text('ai_screen_status'),
    removedAt: timestamp('removed_at', { withTimezone: true, mode: 'date' }),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'comments_post_id_fkey',
      columns: [table.postId],
      foreignColumns: [posts.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'comments_author_id_fkey',
      columns: [table.authorId],
      foreignColumns: [users.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'comments_parent_id_fkey',
      columns: [table.parentId],
      foreignColumns: [table.id],
    }).onDelete('cascade'),
    check('comments_status_check', sql`${table.status} in ('live', 'held', 'removed', 'pending')`),
    check(
      'comments_ai_screen_status_check',
      sql`${table.aiScreenStatus} in ('ok', 'refused', 'error', 'budget')`,
    ),
    index('comments_post').on(table.postId, table.id),
    index('comments_parent')
      .on(table.parentId)
      .where(sql`${table.parentId} is not null`),
    index('comments_author').on(table.authorId, table.id),
    index('comments_pending')
      .on(table.id)
      .where(sql`${table.status} = 'pending'`),
  ],
);

export type CommentRow = typeof comments.$inferSelect;
export type NewCommentRow = typeof comments.$inferInsert;

/**
 * Who blocked whom (T-blocks). Both directions disappear for each other through the shared
 * visibility rule.
 */
export const blocks = pgTable(
  'blocks',
  {
    blockerId: uuid('blocker_id').notNull(),
    blockedId: uuid('blocked_id').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ name: 'blocks_pkey', columns: [table.blockerId, table.blockedId] }),
    foreignKey({
      name: 'blocks_blocker_id_fkey',
      columns: [table.blockerId],
      foreignColumns: [users.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'blocks_blocked_id_fkey',
      columns: [table.blockedId],
      foreignColumns: [users.id],
    }).onDelete('cascade'),
    check('blocks_not_self_check', sql`${table.blockerId} <> ${table.blockedId}`),
    index('blocks_blocked').on(table.blockedId, table.blockerId),
  ],
);

export type BlockRow = typeof blocks.$inferSelect;
export type NewBlockRow = typeof blocks.$inferInsert;

/**
 * A user's request to be recognised as a filed candidate (T-claims). The claim is proved by an
 * email from `sender_email`, at the domain of `website`, carrying `code` in its subject (D-798);
 * no contact detail from a filing is stored (D-084). `evidence`, `website` and `sender_email`
 * are never logged.
 */
export const claims = pgTable(
  'claims',
  {
    id: uuid('id').primaryKey(),
    userId: uuid('user_id').notNull(),
    personId: uuid('person_id').notNull(),
    evidence: text('evidence'),
    website: text('website').notNull(),
    senderEmail: text('sender_email').notNull(),
    code: text('code').notNull(),
    status: text('status').notNull().default('pending'),
    decidedBy: uuid('decided_by'),
    decidedAt: timestamp('decided_at', { withTimezone: true, mode: 'date' }),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'claims_user_id_fkey',
      columns: [table.userId],
      foreignColumns: [users.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'claims_person_id_fkey',
      columns: [table.personId],
      foreignColumns: [people.id],
    }),
    foreignKey({
      name: 'claims_decided_by_fkey',
      columns: [table.decidedBy],
      foreignColumns: [users.id],
    }).onDelete('set null'),
    check(
      'claims_status_check',
      sql`${table.status} in ('pending', 'approved', 'rejected', 'revoked')`,
    ),
    uniqueIndex('claims_one_pending')
      .on(table.userId)
      .where(sql`${table.status} = 'pending'`),
    uniqueIndex('claims_one_approved_user')
      .on(table.userId)
      .where(sql`${table.status} = 'approved'`),
    uniqueIndex('claims_one_approved_person')
      .on(table.personId)
      .where(sql`${table.status} = 'approved'`),
    index('claims_queue')
      .on(table.id)
      .where(sql`${table.status} = 'pending'`),
    index('claims_person').on(table.personId),
    index('claims_user').on(table.userId, table.id.desc().nullsFirst()),
  ],
);

export type ClaimRow = typeof claims.$inferSelect;
export type NewClaimRow = typeof claims.$inferInsert;

/**
 * An "I'll help" offer from a user to a candidate (T-help_offers). A withdrawn offer keeps its
 * row with `withdrawn_at` set, so the daily limit and the one notice per pair per 30 days are
 * countable from this table.
 */
export const helpOffers = pgTable(
  'help_offers',
  {
    userId: uuid('user_id').notNull(),
    candidateUserId: uuid('candidate_user_id').notNull(),
    withdrawnAt: timestamp('withdrawn_at', { withTimezone: true, mode: 'date' }),
    notifiedAt: timestamp('notified_at', { withTimezone: true, mode: 'date' }),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ name: 'help_offers_pkey', columns: [table.userId, table.candidateUserId] }),
    foreignKey({
      name: 'help_offers_user_id_fkey',
      columns: [table.userId],
      foreignColumns: [users.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'help_offers_candidate_user_id_fkey',
      columns: [table.candidateUserId],
      foreignColumns: [users.id],
    }).onDelete('cascade'),
    check('help_offers_not_self_check', sql`${table.userId} <> ${table.candidateUserId}`),
    index('help_offers_candidate').on(table.candidateUserId, table.createdAt.desc().nullsFirst()),
    index('help_offers_user').on(table.userId, table.createdAt.desc().nullsFirst()),
  ],
);

export type HelpOfferRow = typeof helpOffers.$inferSelect;
export type NewHelpOfferRow = typeof helpOffers.$inferInsert;
