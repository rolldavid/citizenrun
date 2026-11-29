import { bigint, index, integer, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';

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
