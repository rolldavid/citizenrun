import type { FeedSnapshotItem } from '@citizenrun/shared';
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
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { users } from './accounts.ts';

/**
 * A user's ranked feed, built once and paged through (T-feed_snapshots). `items` holds
 * FeedSnapshotItem elements in feed order; every writer and reader parses them with that schema.
 */
export const feedSnapshots = pgTable(
  'feed_snapshots',
  {
    id: uuid('id').primaryKey(),
    userId: uuid('user_id').notNull(),
    arm: text('arm').notNull(),
    modelVersion: text('model_version'),
    logFeatures: boolean('log_features').notNull().default(false),
    items: jsonb('items').$type<FeedSnapshotItem[]>().notNull(),
    /** users.feed_revision when the order was made; null, which matches none, from a version without it. */
    feedRevision: integer('feed_revision'),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'feed_snapshots_user_id_fkey',
      columns: [table.userId],
      foreignColumns: [users.id],
    }).onDelete('cascade'),
    check('feed_snapshots_arm_check', sql`${table.arm} in ('rules', 'model')`),
    index('feed_snapshots_user').on(table.userId, table.id.desc().nullsFirst()),
  ],
);

export type FeedSnapshotRow = typeof feedSnapshots.$inferSelect;
export type NewFeedSnapshotRow = typeof feedSnapshots.$inferInsert;

/** Items a user chose "Not interested" on; they never return (T-feed_hides). */
export const feedHides = pgTable(
  'feed_hides',
  {
    userId: uuid('user_id').notNull(),
    itemKey: text('item_key').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ name: 'feed_hides_pkey', columns: [table.userId, table.itemKey] }),
    foreignKey({
      name: 'feed_hides_user_id_fkey',
      columns: [table.userId],
      foreignColumns: [users.id],
    }).onDelete('cascade'),
  ],
);

export type FeedHideRow = typeof feedHides.$inferSelect;
export type NewFeedHideRow = typeof feedHides.$inferInsert;

/** When each item was last shown to a user (T-feed_seen); kept 30 days. */
export const feedSeen = pgTable(
  'feed_seen',
  {
    userId: uuid('user_id').notNull(),
    itemKey: text('item_key').notNull(),
    lastShownAt: timestamp('last_shown_at', { withTimezone: true, mode: 'date' })
      .notNull()
      .defaultNow(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ name: 'feed_seen_pkey', columns: [table.userId, table.itemKey] }),
    foreignKey({
      name: 'feed_seen_user_id_fkey',
      columns: [table.userId],
      foreignColumns: [users.id],
    }).onDelete('cascade'),
    index('feed_seen_shown').on(table.lastShownAt),
  ],
);

export type FeedSeenRow = typeof feedSeen.$inferSelect;
export type NewFeedSeenRow = typeof feedSeen.$inferInsert;

/**
 * A user's learned weights for issues, office types and card types, private to the user
 * (T-user_affinities). `real` is a 4-byte float: compare read-back weights with a tolerance.
 */
export const userAffinities = pgTable(
  'user_affinities',
  {
    userId: uuid('user_id').notNull(),
    kind: text('kind').notNull(),
    key: text('key').notNull(),
    weight: real('weight').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({
      name: 'user_affinities_pkey',
      columns: [table.userId, table.kind, table.key],
    }),
    foreignKey({
      name: 'user_affinities_user_id_fkey',
      columns: [table.userId],
      foreignColumns: [users.id],
    }).onDelete('cascade'),
    check(
      'user_affinities_kind_check',
      sql`${table.kind} in ('issue', 'office_type', 'card_type')`,
    ),
    check('user_affinities_weight_check', sql`${table.weight} between -0.5 and 0.5`),
  ],
);

export type UserAffinityRow = typeof userAffinities.$inferSelect;
export type NewUserAffinityRow = typeof userAffinities.$inferInsert;

/** The nightly suggested follows, replaced per user (T-suggestions). `target_id` has no foreign key. */
export const suggestions = pgTable(
  'suggestions',
  {
    userId: uuid('user_id').notNull(),
    targetType: text('target_type').notNull(),
    targetId: uuid('target_id').notNull(),
    score: real('score').notNull(),
    reason: text('reason'),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({
      name: 'suggestions_pkey',
      columns: [table.userId, table.targetType, table.targetId],
    }),
    foreignKey({
      name: 'suggestions_user_id_fkey',
      columns: [table.userId],
      foreignColumns: [users.id],
    }).onDelete('cascade'),
    check(
      'suggestions_target_type_check',
      sql`${table.targetType} in ('user', 'person', 'office')`,
    ),
    check(
      'suggestions_reason_check',
      sql`${table.reason} in ('co_follow', 'declared_in_district', 'posts_in_district', 'candidate_in_district', 'candidate_on_issue', 'similar_office')`,
    ),
    index('suggestions_user_score').on(table.userId, table.score.desc().nullsFirst()),
    index('suggestions_target').on(table.targetType, table.targetId),
  ],
);

export type SuggestionRow = typeof suggestions.$inferSelect;
export type NewSuggestionRow = typeof suggestions.$inferInsert;

/**
 * The model registry (T-model_versions). `model` and `metrics` are validated in code before they
 * are stored; at most one version of a name is active.
 */
export const modelVersions = pgTable(
  'model_versions',
  {
    id: uuid('id').primaryKey(),
    name: text('name').notNull(),
    version: text('version').notNull(),
    objectKey: text('object_key').notNull(),
    model: jsonb('model').$type<Record<string, unknown>>(),
    metrics: jsonb('metrics').$type<Record<string, unknown>>(),
    status: text('status').notNull().default('candidate'),
    activatedAt: timestamp('activated_at', { withTimezone: true, mode: 'date' }),
    activatedBy: uuid('activated_by'),
    retiredAt: timestamp('retired_at', { withTimezone: true, mode: 'date' }),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'model_versions_activated_by_fkey',
      columns: [table.activatedBy],
      foreignColumns: [users.id],
    }).onDelete('set null'),
    unique('model_versions_name_version_key').on(table.name, table.version),
    check(
      'model_versions_status_check',
      sql`${table.status} in ('candidate', 'active', 'retired')`,
    ),
    uniqueIndex('model_versions_one_active')
      .on(table.name)
      .where(sql`${table.status} = 'active'`),
  ],
);

export type ModelVersionRow = typeof modelVersions.$inferSelect;
export type NewModelVersionRow = typeof modelVersions.$inferInsert;

/**
 * Search queries that returned an office, with the offices shown and the one tapped
 * (T-search_log). It holds no user id; `clicked_office_id` has no foreign key, so a retired
 * office keeps its clicks.
 */
export const searchLog = pgTable(
  'search_log',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    query: text('query').notNull(),
    resultCount: integer('result_count'),
    powerScores: jsonb('power_scores').$type<{ power_id: string; score: number }[]>(),
    resultOfficeIds: uuid('result_office_ids').array(),
    clickedOfficeId: uuid('clicked_office_id'),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [index('search_log_created').on(table.createdAt)],
);

export type SearchLogRow = typeof searchLog.$inferSelect;
export type NewSearchLogRow = typeof searchLog.$inferInsert;
