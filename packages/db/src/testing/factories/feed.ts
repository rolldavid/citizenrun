import { FeedSnapshotItemSchema, newId, officeItemKey } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Db, Tx } from '../../client.ts';
import {
  feedHides,
  feedSeen,
  feedSnapshots,
  modelVersions,
  searchLog,
  suggestions,
  userAffinities,
} from '../../schema/feed.ts';
import type {
  FeedHideRow,
  FeedSeenRow,
  FeedSnapshotRow,
  ModelVersionRow,
  NewFeedHideRow,
  NewFeedSeenRow,
  NewFeedSnapshotRow,
  NewModelVersionRow,
  NewSearchLogRow,
  NewSuggestionRow,
  NewUserAffinityRow,
  SearchLogRow,
  SuggestionRow,
  UserAffinityRow,
} from '../../schema/feed.ts';
import { feedEvents, feedFeatures } from '../../schema/partitioned.ts';
import type {
  FeedEventRow,
  FeedFeatureRow,
  NewFeedEventRow,
  NewFeedFeatureRow,
} from '../../schema/partitioned.ts';
import { monthPartitionName, monthPartitionStatement } from '../../sql/partitions.ts';
import type { MonthPartitionParent } from '../../sql/partitions.ts';
import { idAt } from '../ids.ts';
import { nextSequence } from '../sequence.ts';
import { insertUser } from './accounts.ts';
import { defaultFactoryContext } from './context.ts';
import type { FactoryContext } from './context.ts';

// The search log factory and the feed and learning factories (TEST-harness-factories). The
// search query is not marked: the table keeps query text by design. No feed table holds typed
// text, so none of these factories writes the run marker.

/** The overrides of the SearchLogRow factory: any column but the identity `id`. */
export type SearchLogRowOverrides = Omit<Partial<NewSearchLogRow>, 'id'>;

/**
 * A logged search for `fixture query` with no counts, no offices and no click. `created_at` is
 * the override when given, else the column default.
 */
export function makeSearchLogRow(overrides: SearchLogRowOverrides = {}): NewSearchLogRow {
  return {
    query: 'fixture query',
    resultCount: null,
    powerScores: null,
    resultOfficeIds: null,
    clickedOfficeId: null,
    ...overrides,
  };
}

/** Writes makeSearchLogRow(overrides) and returns the stored row, with its identity `id`. */
export async function insertSearchLogRow(
  db: Db | Tx,
  overrides: SearchLogRowOverrides = {},
): Promise<SearchLogRow> {
  const [row] = await db.insert(searchLog).values(makeSearchLogRow(overrides)).returning();
  if (row === undefined) {
    throw new Error('The search_log insert returned no row.');
  }
  return row;
}

/**
 * Creates the partition of `parent` for the UTC month of `at` when it does not exist, with the
 * name and bounds `os_ensure_month_partitions` writes. There is no default partition (D-237), so a
 * row dated outside the months the template made needs this first.
 */
export async function ensureMonthPartition(
  db: Db | Tx,
  parent: MonthPartitionParent,
  at: Date,
): Promise<void> {
  const [found] = await db.execute<{ reg: string | null }>(
    sql`select to_regclass(${monthPartitionName(parent, at)})::text as reg`,
    'objects',
  );
  if (found?.reg === null || found?.reg === undefined) {
    await db.execute(monthPartitionStatement(parent, at));
  }
}

const StoredItemsSchema = z.array(FeedSnapshotItemSchema);

/**
 * The overrides of the FeedSnapshot factory. `items` is checked against FeedSnapshotItem before
 * it is used, so a test cannot store a shape the feed builder could not.
 */
export type FeedSnapshotOverrides = Omit<Partial<NewFeedSnapshotRow>, 'items'> & {
  items?: readonly unknown[];
};

/** A `rules` snapshot with no model, no feature logging and no items, unless overridden. */
export function makeFeedSnapshot(overrides: FeedSnapshotOverrides = {}): NewFeedSnapshotRow {
  const { items = [], ...columns } = overrides;
  return {
    id: columns.createdAt === undefined ? newId() : idAt(columns.createdAt),
    userId: newId(),
    arm: 'rules',
    modelVersion: null,
    logFeatures: false,
    feedRevision: 0,
    ...columns,
    items: StoredItemsSchema.parse(items),
  };
}

/** Writes makeFeedSnapshot(overrides), creating its user when `userId` is not given. */
export async function insertFeedSnapshot(
  db: Db,
  overrides: FeedSnapshotOverrides = {},
  ctx: FactoryContext = defaultFactoryContext(),
): Promise<FeedSnapshotRow> {
  const values = makeFeedSnapshot(overrides);
  const userId = overrides.userId ?? (await insertUser(db, {}, ctx)).id;
  const [row] = await db
    .insert(feedSnapshots)
    .values({ ...values, userId })
    .returning();
  if (row === undefined) {
    throw new Error('The feed_snapshots insert returned no row.');
  }
  return row;
}

/** The overrides of the FeedEvent factory: any column but the identity `id`. */
export type FeedEventOverrides = Omit<Partial<NewFeedEventRow>, 'id'>;

/** A `rules` impression of an office card at position 0 from the web, dated `ctx.now`. */
export function makeFeedEvent(
  overrides: FeedEventOverrides = {},
  ctx: FactoryContext = defaultFactoryContext(),
): NewFeedEventRow {
  return {
    userId: newId(),
    snapshotId: null,
    sessionId: newId(),
    itemKey: officeItemKey(newId()),
    cardType: 'run_against',
    position: 0,
    event: 'impression',
    value: null,
    explore: false,
    arm: 'rules',
    modelVersion: null,
    platform: 'web',
    createdAt: ctx.now,
    ...overrides,
  };
}

/**
 * Writes makeFeedEvent(overrides), creating its user when `userId` is not given and the month
 * partition of its `created_at` when that is missing. Returns the stored row.
 */
export async function insertFeedEvent(
  db: Db,
  overrides: FeedEventOverrides = {},
  ctx: FactoryContext = defaultFactoryContext(),
): Promise<FeedEventRow> {
  const values = makeFeedEvent(overrides, ctx);
  const userId = overrides.userId ?? (await insertUser(db, {}, ctx)).id;
  const createdAt = values.createdAt ?? ctx.now;
  await ensureMonthPartition(db, 'feed_events', createdAt);
  const [row] = await db
    .insert(feedEvents)
    .values({ ...values, userId, createdAt })
    .returning();
  if (row === undefined) {
    throw new Error('The feed_events insert returned no row.');
  }
  return row;
}

/** The overrides of the FeedFeature factory. */
export type FeedFeatureOverrides = Partial<NewFeedFeatureRow>;

/** The features of one office item of a `rules` snapshot, dated `ctx.now`. */
export function makeFeedFeature(
  overrides: FeedFeatureOverrides = {},
  ctx: FactoryContext = defaultFactoryContext(),
): NewFeedFeatureRow {
  return {
    snapshotId: newId(),
    itemKey: officeItemKey(newId()),
    userId: newId(),
    arm: 'rules',
    modelVersion: null,
    features: { term_r: 0.7 },
    createdAt: ctx.now,
    ...overrides,
  };
}

/**
 * Writes makeFeedFeature(overrides), creating its user when `userId` is not given and the month
 * partition of its `created_at` when that is missing. Returns the stored row.
 */
export async function insertFeedFeature(
  db: Db,
  overrides: FeedFeatureOverrides = {},
  ctx: FactoryContext = defaultFactoryContext(),
): Promise<FeedFeatureRow> {
  const values = makeFeedFeature(overrides, ctx);
  const userId = overrides.userId ?? (await insertUser(db, {}, ctx)).id;
  const createdAt = values.createdAt ?? ctx.now;
  await ensureMonthPartition(db, 'feed_features', createdAt);
  const [row] = await db
    .insert(feedFeatures)
    .values({ ...values, userId, createdAt })
    .returning();
  if (row === undefined) {
    throw new Error('The feed_features insert returned no row.');
  }
  return row;
}

/** A hidden office item. Without a `userId` the row names a new id; insertFeedHide creates the user. */
export function makeFeedHide(overrides: Partial<NewFeedHideRow> = {}): NewFeedHideRow {
  return { userId: newId(), itemKey: officeItemKey(newId()), ...overrides };
}

/** Writes makeFeedHide(overrides), creating its user when `userId` is not given. */
export async function insertFeedHide(
  db: Db,
  overrides: Partial<NewFeedHideRow> = {},
  ctx: FactoryContext = defaultFactoryContext(),
): Promise<FeedHideRow> {
  const userId = overrides.userId ?? (await insertUser(db, {}, ctx)).id;
  const [row] = await db
    .insert(feedHides)
    .values(makeFeedHide({ ...overrides, userId }))
    .returning();
  if (row === undefined) {
    throw new Error('The feed_hides insert returned no row.');
  }
  return row;
}

/**
 * An office item shown to a user; `last_shown_at` is the database default unless given. Without a
 * `userId` the row names a new id; insertFeedSeen creates the user.
 */
export function makeFeedSeen(overrides: Partial<NewFeedSeenRow> = {}): NewFeedSeenRow {
  return { userId: newId(), itemKey: officeItemKey(newId()), ...overrides };
}

/** Writes makeFeedSeen(overrides), creating its user when `userId` is not given. */
export async function insertFeedSeen(
  db: Db,
  overrides: Partial<NewFeedSeenRow> = {},
  ctx: FactoryContext = defaultFactoryContext(),
): Promise<FeedSeenRow> {
  const userId = overrides.userId ?? (await insertUser(db, {}, ctx)).id;
  const [row] = await db
    .insert(feedSeen)
    .values(makeFeedSeen({ ...overrides, userId }))
    .returning();
  if (row === undefined) {
    throw new Error('The feed_seen insert returned no row.');
  }
  return row;
}

/**
 * A weight of 0.1 on the issue `schools`. Without a `userId` the row names a new id;
 * insertUserAffinity creates the user.
 */
export function makeUserAffinity(overrides: Partial<NewUserAffinityRow> = {}): NewUserAffinityRow {
  return { userId: newId(), kind: 'issue', key: 'schools', weight: 0.1, ...overrides };
}

/** Writes makeUserAffinity(overrides), creating its user when `userId` is not given. */
export async function insertUserAffinity(
  db: Db,
  overrides: Partial<NewUserAffinityRow> = {},
  ctx: FactoryContext = defaultFactoryContext(),
): Promise<UserAffinityRow> {
  const userId = overrides.userId ?? (await insertUser(db, {}, ctx)).id;
  const [row] = await db
    .insert(userAffinities)
    .values(makeUserAffinity({ ...overrides, userId }))
    .returning();
  if (row === undefined) {
    throw new Error('The user_affinities insert returned no row.');
  }
  return row;
}

/**
 * A `co_follow` suggestion of a user, score 1. Without a `userId` or a `targetId` the row names
 * new ids; insertSuggestion creates the users.
 */
export function makeSuggestion(overrides: Partial<NewSuggestionRow> = {}): NewSuggestionRow {
  return {
    userId: newId(),
    targetType: 'user',
    targetId: newId(),
    score: 1,
    reason: 'co_follow',
    ...overrides,
  };
}

/**
 * Writes makeSuggestion(overrides), creating the user it is for when `userId` is not given and,
 * for a `user` target with no `targetId`, the suggested user.
 */
export async function insertSuggestion(
  db: Db,
  overrides: Partial<NewSuggestionRow> = {},
  ctx: FactoryContext = defaultFactoryContext(),
): Promise<SuggestionRow> {
  const userId = overrides.userId ?? (await insertUser(db, {}, ctx)).id;
  const targetType = overrides.targetType ?? 'user';
  const targetId =
    overrides.targetId ?? (targetType === 'user' ? (await insertUser(db, {}, ctx)).id : newId());
  const [row] = await db
    .insert(suggestions)
    .values(makeSuggestion({ ...overrides, userId, targetType, targetId }))
    .returning();
  if (row === undefined) {
    throw new Error('The suggestions insert returned no row.');
  }
  return row;
}

/**
 * A `candidate` version of `feed_engage` named `20270101-<the factory sequence as 7 hex digits>`,
 * with its object key and no model or metrics.
 */
export function makeModelVersion(overrides: Partial<NewModelVersionRow> = {}): NewModelVersionRow {
  const name = overrides.name ?? 'feed_engage';
  const version = overrides.version ?? `20270101-${nextSequence().toString(16).padStart(7, '0')}`;
  return {
    id: overrides.createdAt === undefined ? newId() : idAt(overrides.createdAt),
    name,
    version,
    objectKey: `models/${name}/${version}/model.json`,
    model: null,
    metrics: null,
    status: 'candidate',
    activatedAt: null,
    activatedBy: null,
    retiredAt: null,
    ...overrides,
  };
}

/** Writes makeModelVersion(overrides) and returns the stored row. */
export async function insertModelVersion(
  db: Db,
  overrides: Partial<NewModelVersionRow> = {},
): Promise<ModelVersionRow> {
  const [row] = await db.insert(modelVersions).values(makeModelVersion(overrides)).returning();
  if (row === undefined) {
    throw new Error('The model_versions insert returned no row.');
  }
  return row;
}
