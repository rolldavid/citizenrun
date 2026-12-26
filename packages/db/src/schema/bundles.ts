import type { TileFilterKeys } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  foreignKey,
  index,
  jsonb,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { geometry } from '../types.ts';

const multiPolygon3857 = geometry('MultiPolygon', 3857);

/** The history of bundle loads with their counts and gate results (T-data_bundles). */
export const dataBundles = pgTable(
  'data_bundles',
  {
    id: uuid('id').primaryKey(),
    version: text('version').notNull(),
    kind: text('kind').notNull().default('full'),
    status: text('status').notNull(),
    stats: jsonb('stats').$type<Record<string, unknown>>(),
    /** When this bundle's rows were last written; null while none of them is in place. */
    loadedAt: timestamp('loaded_at', { withTimezone: true, mode: 'date' }),
    /** Set when undo records of rows still in place were deleted: the bundle can no longer be reverted. */
    changesPurgedAt: timestamp('changes_purged_at', { withTimezone: true, mode: 'date' }),
    /** When the edition was published, as its pointer says; null for one that no poll found. */
    publishedAt: timestamp('published_at', { withTimezone: true, mode: 'date' }),
    /** When its last load began to read it. */
    loadStartedAt: timestamp('load_started_at', { withTimezone: true, mode: 'date' }),
    /** For each lane the edition brings, a hash of its files and the date of its oldest source (D-1135). */
    lanes: jsonb('lanes').$type<Record<string, { files: string; oldest_source: string | null }>>(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    unique('data_bundles_version_key').on(table.version),
    check('data_bundles_kind_check', sql`${table.kind} in ('full', 'filings', 'money', 'records')`),
    check(
      'data_bundles_status_check',
      sql`${table.status} in ('loading', 'loaded', 'rejected', 'held', 'reverted')`,
    ),
    index('data_bundles_loaded')
      .on(table.kind, table.loadedAt.desc().nullsFirst())
      .where(sql`${table.status} = 'loaded'`),
  ],
);

export type DataBundleRow = typeof dataBundles.$inferSelect;
export type NewDataBundleRow = typeof dataBundles.$inferInsert;

/** The prior values a load replaced, so a revert can restore them (T-bundle_changes). */
export const bundleChanges = pgTable(
  'bundle_changes',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    bundleId: uuid('bundle_id').notNull(),
    tableName: text('table_name').notNull(),
    rowKey: jsonb('row_key').$type<Record<string, string>>().notNull(),
    op: text('op').notNull(),
    before: jsonb('before').$type<Record<string, unknown>>(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'bundle_changes_bundle_id_fkey',
      columns: [table.bundleId],
      foreignColumns: [dataBundles.id],
    }).onDelete('cascade'),
    check('bundle_changes_op_check', sql`${table.op} in ('insert', 'update', 'retire', 'delete')`),
    index('bundle_changes_bundle').on(table.bundleId, table.tableName),
  ],
);

export type BundleChangeRow = typeof bundleChanges.$inferSelect;
export type NewBundleChangeRow = typeof bundleChanges.$inferInsert;

/**
 * The tile version every tile URL carries, so each API replica serves the same one
 * (T-tile_versions). `version` is the first 12 hex characters of `id` with dashes removed.
 */
export const tileVersions = pgTable(
  'tile_versions',
  {
    id: uuid('id').primaryKey(),
    version: text('version').notNull(),
    bundleId: uuid('bundle_id'),
    status: text('status').notNull().default('warming'),
    /** The filter keys this version's tiles carry; null for a version whose tiles have none. */
    filterKeys: jsonb('filter_keys').$type<TileFilterKeys>(),
    activatedAt: timestamp('activated_at', { withTimezone: true, mode: 'date' }),
    retiredAt: timestamp('retired_at', { withTimezone: true, mode: 'date' }),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'tile_versions_bundle_id_fkey',
      columns: [table.bundleId],
      foreignColumns: [dataBundles.id],
    }).onDelete('set null'),
    unique('tile_versions_version_key').on(table.version),
    check('tile_versions_version_check', sql`${table.version} ~ '^[a-z0-9]{6,24}$'`),
    check('tile_versions_status_check', sql`${table.status} in ('warming', 'current', 'retired')`),
    uniqueIndex('tile_versions_one_current')
      .on(sql`(true)`)
      .where(sql`${table.status} = 'current'`),
  ],
);

export type TileVersionRow = typeof tileVersions.$inferSelect;
export type NewTileVersionRow = typeof tileVersions.$inferInsert;

/**
 * The union of the covered states' display geometry, per tile version and mask band, which every
 * mask tile of that version is cut from (D-929). Null when no state is covered.
 */
export const tileMaskUnions = pgTable(
  'tile_mask_unions',
  {
    version: text('version').notNull(),
    band: smallint('band').notNull(),
    geom: multiPolygon3857('geom'),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ name: 'tile_mask_unions_pkey', columns: [table.version, table.band] }),
    foreignKey({
      name: 'tile_mask_unions_version_fkey',
      columns: [table.version],
      foreignColumns: [tileVersions.version],
    }).onDelete('cascade'),
    check('tile_mask_unions_band_check', sql`${table.band} in (0, 1, 2)`),
  ],
);
