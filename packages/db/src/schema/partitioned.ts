import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';

// The partitioned tables, declared for typing only (D-237). They and their month partitions are
// created in SQL migrations; `schema/index.ts` never re-exports this file, so `drizzle-kit
// generate` never emits or diffs them.

/** A flat object of small scalars; never text a user typed. */
export type AppEventProps = Record<string, string | number | boolean | null>;

/** The general product event log, partitioned by month of `created_at` (T-app_events). */
export const appEvents = pgTable(
  'app_events',
  {
    id: bigint('id', { mode: 'number' }).generatedAlwaysAsIdentity(),
    userId: uuid('user_id'),
    name: text('name').notNull(),
    props: jsonb('props').$type<AppEventProps>().notNull().default({}),
    platform: text('platform'),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ name: 'app_events_pkey', columns: [table.createdAt, table.id] }),
    check('app_events_platform_check', sql`${table.platform} in ('ios', 'android', 'web')`),
    index('app_events_user').on(table.userId, table.createdAt),
    index('app_events_name').on(table.name, table.createdAt),
  ],
);

export type AppEventRow = typeof appEvents.$inferSelect;
export type NewAppEventRow = typeof appEvents.$inferInsert;

/**
 * What happened to each feed item, partitioned by month of `created_at` (T-feed_events). It has
 * no foreign key to `users`; account deletion removes a user's rows explicitly.
 */
export const feedEvents = pgTable(
  'feed_events',
  {
    id: bigint('id', { mode: 'number' }).generatedAlwaysAsIdentity(),
    userId: uuid('user_id').notNull(),
    snapshotId: uuid('snapshot_id'),
    sessionId: uuid('session_id'),
    itemKey: text('item_key').notNull(),
    cardType: text('card_type').notNull(),
    position: integer('position'),
    event: text('event').notNull(),
    value: integer('value'),
    explore: boolean('explore').notNull().default(false),
    arm: text('arm'),
    modelVersion: text('model_version'),
    platform: text('platform'),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ name: 'feed_events_pkey', columns: [table.createdAt, table.id] }),
    check(
      'feed_events_event_check',
      sql`${table.event} in ('impression', 'dwell', 'open', 'like', 'comment', 'repost', 'share', 'follow', 'bookmark', 'run', 'hide', 'help')`,
    ),
    check('feed_events_arm_check', sql`${table.arm} in ('rules', 'model')`),
    check('feed_events_platform_check', sql`${table.platform} in ('ios', 'android', 'web')`),
    index('feed_events_user').on(table.userId, table.createdAt),
  ],
);

export type FeedEventRow = typeof feedEvents.$inferSelect;
export type NewFeedEventRow = typeof feedEvents.$inferInsert;

/**
 * The feature values an item was scored with, for snapshots that log features, partitioned by
 * month of `created_at` (T-feed_features). Numbers only, keyed by feature name.
 */
export const feedFeatures = pgTable(
  'feed_features',
  {
    snapshotId: uuid('snapshot_id').notNull(),
    itemKey: text('item_key').notNull(),
    userId: uuid('user_id').notNull(),
    arm: text('arm').notNull(),
    modelVersion: text('model_version'),
    features: jsonb('features').$type<Record<string, number>>().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({
      name: 'feed_features_pkey',
      columns: [table.snapshotId, table.itemKey, table.createdAt],
    }),
    check('feed_features_arm_check', sql`${table.arm} in ('rules', 'model')`),
    index('feed_features_user').on(table.userId),
  ],
);

export type FeedFeatureRow = typeof feedFeatures.$inferSelect;
export type NewFeedFeatureRow = typeof feedFeatures.$inferInsert;
