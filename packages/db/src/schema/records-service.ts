import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { people } from './people.ts';
import { recordBodies } from './records.ts';

// Not re-exported by schema/index.ts: reached only through the records entry (CTL-109).
// A member's attendance per body and period (T-member_attendance), loaded from a `records`
// bundle's body parts. A child row with a composite key and no source_key (F1).

/** Roll calls held during a member's service in one period, and how the member is recorded on them (T-member_attendance). */
export const memberAttendance = pgTable(
  'member_attendance',
  {
    bodyId: uuid('body_id').notNull(),
    personId: uuid('person_id').notNull(),
    periodKey: text('period_key').notNull(),
    periodKind: text('period_kind').notNull(),
    periodFrom: date('period_from', { mode: 'string' }).notNull(),
    periodTo: date('period_to', { mode: 'string' }).notNull(),
    rollCallsHeld: integer('roll_calls_held').notNull(),
    recorded: integer('recorded').notNull(),
    present: integer('present').notNull(),
    missed: integer('missed').notNull(),
    excused: integer('excused'), // null: the source does not record it
    complete: boolean('complete').notNull(),
    sourceUrl: text('source_url').notNull(),
    asOf: date('as_of', { mode: 'string' }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({
      name: 'member_attendance_pkey',
      columns: [table.bodyId, table.personId, table.periodKey],
    }),
    foreignKey({
      name: 'member_attendance_body_id_fkey',
      columns: [table.bodyId],
      foreignColumns: [recordBodies.id],
    }),
    foreignKey({
      name: 'member_attendance_person_id_fkey',
      columns: [table.personId],
      foreignColumns: [people.id],
    }),
    check('member_attendance_kind_check', sql`period_kind in ('congress', 'session', 'term')`),
    check(
      'member_attendance_key_check',
      sql`period_key ~ '^(c[0-9]{1,3}|s[A-Za-z0-9._-]{1,60}|term)$'
    and ((period_kind = 'congress') = (period_key like 'c%'))
    and ((period_kind = 'term') = (period_key = 'term'))`,
    ),
    check('member_attendance_dates_check', sql`period_from <= period_to`),
    check(
      'member_attendance_counts_check',
      sql`roll_calls_held >= 1 and recorded between 0 and roll_calls_held
    and present >= 0 and missed >= 0 and coalesce(excused, 0) >= 0
    and present + missed + coalesce(excused, 0) = recorded`,
    ),
    check(
      'member_attendance_complete_check',
      sql`complete = (recorded * 20 >= roll_calls_held * 19)`,
    ),
    check('member_attendance_source_url_check', sql`source_url like 'https://%'`),
    index('member_attendance_person').on(table.personId),
  ],
);

export type MemberAttendanceRow = typeof memberAttendance.$inferSelect;
export type NewMemberAttendanceRow = typeof memberAttendance.$inferInsert;
