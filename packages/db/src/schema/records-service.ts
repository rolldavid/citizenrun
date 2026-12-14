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
  smallint,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { people } from './people.ts';
import { recordBodies } from './records.ts';

// Not re-exported by schema/index.ts: reached only through the records entry (CTL-109).
// The committees of Congress and the state legislatures with their members' seats
// (T-record_committees, T-committee_seats), loaded from a `records` bundle's scope parts, and a
// member's attendance per body and period (T-member_attendance), loaded from its body parts. A
// seat and an attendance row are child rows with composite keys and no source_key (F1).

/** A committee or subcommittee as its source writes it (T-record_committees); retired, never deleted. */
export const recordCommittees = pgTable(
  'record_committees',
  {
    id: uuid('id').primaryKey(),
    sourceKey: text('source_key').notNull(),
    scope: text('scope').notNull(), // 'US' or a state code
    chamber: text('chamber').notNull(),
    parentId: uuid('parent_id'),
    classification: text('classification').notNull(),
    name: text('name').notNull(), // as the source writes it
    url: text('url'), // the committee's own official page
    sourceUrl: text('source_url').notNull(),
    checkedAt: timestamp('checked_at', { withTimezone: true, mode: 'date' }).notNull(),
    retiredAt: timestamp('retired_at', { withTimezone: true, mode: 'date' }),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    unique('record_committees_source_key_key').on(table.sourceKey),
    foreignKey({
      name: 'record_committees_parent_id_fkey',
      columns: [table.parentId],
      foreignColumns: [table.id],
    }),
    check(
      'record_committees_source_key_check',
      sql`source_key ~ '^(congress-committee:[A-Z]{4}([0-9]{2})?|openstates:ocd-organization/[0-9a-f-]{36})$'`,
    ),
    check('record_committees_scope_check', sql`scope ~ '^(US|[A-Z]{2})$'`),
    check(
      'record_committees_chamber_check',
      sql`chamber in ('house', 'senate', 'joint', 'lower', 'upper', 'legislature')`,
    ),
    check(
      'record_committees_classification_check',
      sql`classification in ('committee', 'subcommittee')`,
    ),
    check(
      'record_committees_parent_check',
      sql`(classification = 'subcommittee') = (parent_id is not null)`,
    ),
    check('record_committees_url_check', sql`url like 'https://%'`),
    check('record_committees_source_url_check', sql`source_url like 'https://%'`),
    index('record_committees_scope')
      .on(table.scope, table.chamber)
      .where(sql`retired_at is null`),
  ],
);

/** One member's seat on one committee (T-committee_seats), with every source that lists it. */
export const committeeSeats = pgTable(
  'committee_seats',
  {
    committeeId: uuid('committee_id').notNull(),
    personId: uuid('person_id').notNull(),
    role: text('role').notNull(),
    roleAsWritten: text('role_as_written'), // the source's title, when it gives one
    side: text('side'),
    rank: smallint('rank'),
    sources: text('sources').array().notNull(), // data/sources.yaml ids that list the seat
    conflict: boolean('conflict').notNull(), // D-944: a second source disagrees
    checkedAt: timestamp('checked_at', { withTimezone: true, mode: 'date' }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({
      name: 'committee_seats_pkey',
      columns: [table.committeeId, table.personId],
    }),
    foreignKey({
      name: 'committee_seats_committee_id_fkey',
      columns: [table.committeeId],
      foreignColumns: [recordCommittees.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'committee_seats_person_id_fkey',
      columns: [table.personId],
      foreignColumns: [people.id],
    }),
    check(
      'committee_seats_role_check',
      sql`role in ('chair', 'vice_chair', 'ranking_member', 'member', 'ex_officio', 'other')`,
    ),
    check('committee_seats_side_check', sql`side in ('majority', 'minority')`),
    check('committee_seats_rank_check', sql`rank >= 1`),
    check('committee_seats_sources_check', sql`cardinality(sources) >= 1`),
    index('committee_seats_person').on(table.personId),
  ],
);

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

export type RecordCommitteeRow = typeof recordCommittees.$inferSelect;
export type NewRecordCommitteeRow = typeof recordCommittees.$inferInsert;
export type CommitteeSeatRow = typeof committeeSeats.$inferSelect;
export type NewCommitteeSeatRow = typeof committeeSeats.$inferInsert;
export type MemberAttendanceRow = typeof memberAttendance.$inferSelect;
export type NewMemberAttendanceRow = typeof memberAttendance.$inferInsert;
