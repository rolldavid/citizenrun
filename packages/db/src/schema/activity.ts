import { sql } from 'drizzle-orm';
import { bigint, check, foreignKey, pgTable, timestamp, uuid } from 'drizzle-orm/pg-core';
import { dataBundles } from './bundles.ts';

/**
 * How far Activity has read the status changes of each load (T-activity_reads, D-1180): `cursor` is
 * the last `bundle_changes` id read, `done_at` when none was left. It names no person. Its row goes
 * with the load's.
 */
export const activityReads = pgTable(
  'activity_reads',
  {
    bundleId: uuid('bundle_id').primaryKey(),
    cursor: bigint('cursor', { mode: 'number' }).notNull().default(0),
    doneAt: timestamp('done_at', { withTimezone: true, mode: 'date' }),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'activity_reads_bundle_id_fkey',
      columns: [table.bundleId],
      foreignColumns: [dataBundles.id],
    }).onDelete('cascade'),
    check('activity_reads_cursor_check', sql`${table.cursor} >= 0`),
  ],
);

export type ActivityReadRow = typeof activityReads.$inferSelect;
export type NewActivityReadRow = typeof activityReads.$inferInsert;
