import type { BNoDate, BUnnamedSeat } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import {
  bigint,
  boolean,
  char,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  smallint,
  text,
  time,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import type { PgTableExtraConfigValue } from 'drizzle-orm/pg-core';
import { tsvector } from '../types.ts';
import { districts, jurisdictions } from './geo.ts';
import { candidacies, people } from './people.ts';
import { issues, officeTypes, powers } from './reference.ts';

/** The last of the title bands, which count from 0. */
export const LAST_TITLE_BAND = 9;

/**
 * What an index beside the words of an office holds: the band of its title by how many different
 * trigrams it has, 0 for the fewest, and its state. Of two titles that hold the same words, the one
 * with fewer trigrams is the more similar to them. `offices_search` holds this expression, so a
 * change to it needs a migration.
 */
export function officeFacetsSql(title: SQL, state: SQL): SQL {
  return sql`(array[width_bucket(cardinality(show_trgm(${title})), array[16, 17, 18, 19, 20, 22, 25, 30, 36])::text, ${state}::text])`;
}

/** The words of `offices.search` that are the title's, those of weight A. `offices_search` holds this expression too. */
export function titleWordsSql(search: SQL): SQL {
  return sql`(ts_filter(${search}, '{a}'))`;
}

/**
 * One elected position, or one multi-seat body elected at large (T-offices). Every fact column
 * is null until a source gives it (A17). `search` is written only through L-office-search.
 */
export const offices = pgTable(
  'offices',
  {
    id: uuid('id').primaryKey(),
    sourceKey: text('source_key').notNull(),
    slug: text('slug').notNull(),
    tileId: bigint('tile_id', { mode: 'number' }).generatedAlwaysAsIdentity({
      maxValue: 9007199254740991,
    }),
    jurisdictionId: uuid('jurisdiction_id').notNull(),
    districtId: uuid('district_id').notNull(),
    officeTypeId: text('office_type_id').notNull(),
    state: char('state', { length: 2 }).notNull(),
    title: text('title').notNull(),
    placeholder: boolean('placeholder').notNull().default(false),
    seats: integer('seats').notNull().default(1),
    seatsKnown: boolean('seats_known').notNull().default(true), // D-1111: false: `seats` states nothing
    bodySize: integer('body_size'),
    seatsUpNext: integer('seats_up_next'),
    vacantSeatsUpNext: integer('vacant_seats_up_next'),
    unnamedSeats: jsonb('unnamed_seats').$type<BUnnamedSeat[]>(), // why seats have no name; never empty
    noDate: jsonb('no_date').$type<BNoDate>(), // why the next election has no date; null: nothing proves it
    termYears: numeric('term_years'),
    termLimitTerms: integer('term_limit_terms'),
    partisan: boolean('partisan'),
    partySelection: text('party_selection'),
    electorate: integer('electorate'),
    payAnnualCents: bigint('pay_annual_cents', { mode: 'number' }),
    payKind: text('pay_kind'),
    payAmountCents: bigint('pay_amount_cents', { mode: 'number' }),
    payPeriod: text('pay_period'),
    payChangeNote: text('pay_change_note'),
    payMaxCents: bigint('pay_max_cents', { mode: 'number' }), // D-942 O-C
    payMaxPeriod: text('pay_max_period'), // D-942 O-C
    payMaxAnnualCents: bigint('pay_max_annual_cents', { mode: 'number' }), // D-942 O-C
    payMinCents: bigint('pay_min_cents', { mode: 'number' }), // D-1111: shown only, never pay
    payMinPeriod: text('pay_min_period'), // D-1111
    payMinAnnualCents: bigint('pay_min_annual_cents', { mode: 'number' }), // D-1111
    benefits: text('benefits').array(),
    hoursPerWeek: numeric('hours_per_week'),
    fullTime: boolean('full_time'),
    meetingTimes: text('meeting_times').array(),
    fitsDayJob: text('fits_day_job'),
    filingFeeCents: bigint('filing_fee_cents', { mode: 'number' }),
    signaturesRequired: integer('signatures_required'),
    whereToFile: text('where_to_file'),
    eligibility: jsonb('eligibility').$type<unknown[]>(),
    bodyPageUrl: text('body_page_url'), // D-1017: the governing body's official page
    contactUrl: text('contact_url'), // D-1017: the body's official contact page, never a person's
    scale: numeric('scale'),
    pivot: numeric('pivot'),
    termFactor: numeric('term_factor'),
    ease: numeric('ease'),
    easeInputs: jsonb('ease_inputs').$type<unknown[]>(),
    easeConfidence: text('ease_confidence'),
    entrenched: boolean('entrenched'),
    decidedIn: text('decided_in'),
    votesToWin: integer('votes_to_win'),
    votesLow: integer('votes_low'),
    votesHigh: integer('votes_high'),
    votesEstimated: boolean('votes_estimated'),
    effort: jsonb('effort').$type<Record<string, unknown>>(),
    rankBase: numeric('rank_base'),
    // D-943 item 4: written by J-score.offices only.
    paySortCents: bigint('pay_sort_cents', { mode: 'number' }),
    paySortBasis: text('pay_sort_basis'),
    termPayCents: bigint('term_pay_cents', { mode: 'number' }),
    effectiveHourlyCents: bigint('effective_hourly_cents', { mode: 'number' }),
    payFactor: numeric('pay_factor'),
    relevanceBasis: text('relevance_basis'),
    confidenceFactor: numeric('confidence_factor'),
    overallBase: numeric('overall_base'),
    retentionOnly: boolean('retention_only'),
    // D-948: the body-level roll-call count, written by J-bundle.load from B-offices.
    recordActivity: integer('record_activity'),
    nextElectionId: uuid('next_election_id'),
    nextFilingDeadline: date('next_filing_deadline', { mode: 'string' }),
    completeness: text('completeness'),
    fieldMeta: jsonb('field_meta').$type<Record<string, unknown>>().notNull().default({}),
    overrides: jsonb('overrides').$type<Record<string, unknown>>().notNull().default({}),
    search: tsvector('search'),
    changedAt: timestamp('changed_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
    retiredAt: timestamp('retired_at', { withTimezone: true, mode: 'date' }),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  // The return type is written out because offices and elections reference each other.
  (table): PgTableExtraConfigValue[] => [
    foreignKey({
      name: 'offices_jurisdiction_id_fkey',
      columns: [table.jurisdictionId],
      foreignColumns: [jurisdictions.id],
    }),
    foreignKey({
      name: 'offices_district_id_fkey',
      columns: [table.districtId],
      foreignColumns: [districts.id],
    }),
    foreignKey({
      name: 'offices_office_type_id_fkey',
      columns: [table.officeTypeId],
      foreignColumns: [officeTypes.id],
    }),
    foreignKey({
      name: 'offices_next_election_id_fkey',
      columns: [table.nextElectionId],
      foreignColumns: [elections.id],
    }).onDelete('set null'),
    unique('offices_source_key_key').on(table.sourceKey),
    unique('offices_slug_key').on(table.slug),
    unique('offices_tile_id_key').on(table.tileId),
    check(
      'offices_slug_check',
      sql`${table.slug} ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(${table.slug}) <= 120`,
    ),
    check('offices_state_check', sql`${table.state} ~ '^[A-Z]{2}$'`),
    check('offices_seats_check', sql`${table.seats} >= 1`),
    check('offices_seats_up_next_check', sql`${table.seatsUpNext} <= ${table.bodySize}`),
    check(
      'offices_vacant_seats_up_next_check',
      sql`${table.vacantSeatsUpNext} >= 0 and ${table.vacantSeatsUpNext} <= ${table.seatsUpNext}`,
    ),
    check(
      'offices_party_selection_check',
      sql`${table.partySelection} in ('primary_ballot', 'caucus', 'party_meeting')`,
    ),
    check(
      'offices_pay_kind_check',
      sql`${table.payKind} in ('salary', 'stipend', 'per_meeting', 'none')`,
    ),
    check(
      'offices_pay_period_check',
      sql`${table.payPeriod} in ('year', 'month', 'meeting', 'day')`,
    ),
    check(
      'offices_pay_max_period_check',
      sql`${table.payMaxPeriod} in ('meeting', 'day', 'month', 'year')`,
    ),
    check(
      'offices_pay_max_cents_check',
      sql`${table.payMaxCents} >= 0 and ${table.payMaxAnnualCents} >= 0`,
    ),
    check(
      'offices_pay_min_period_check',
      sql`${table.payMinPeriod} in ('meeting', 'day', 'month', 'year')`,
    ),
    check(
      'offices_pay_min_cents_check',
      sql`${table.payMinCents} >= 0 and ${table.payMinAnnualCents} >= 0`,
    ),
    check(
      'offices_benefits_check',
      sql`${table.benefits} <@ array['health', 'retirement', 'other']::text[]`,
    ),
    check(
      'offices_meeting_times_check',
      sql`${table.meetingTimes} <@ array['daytime', 'evenings', 'weekends']::text[]`,
    ),
    check('offices_fits_day_job_check', sql`${table.fitsDayJob} in ('yes', 'likely', 'no')`),
    check('offices_body_page_url_check', sql`${table.bodyPageUrl} like 'https://%'`),
    check('offices_contact_url_check', sql`${table.contactUrl} like 'https://%'`),
    check('offices_ease_check', sql`${table.ease} between 0 and 100`),
    check(
      'offices_ease_confidence_check',
      sql`${table.easeConfidence} in ('high', 'medium', 'low')`,
    ),
    check('offices_decided_in_check', sql`${table.decidedIn} in ('primary', 'general')`),
    check(
      'offices_completeness_check',
      sql`${table.completeness} in ('complete', 'partial', 'minimal')`,
    ),
    check('offices_pay_sort_basis_check', sql`${table.paySortBasis} in ('annual', 'up_to')`),
    check(
      'offices_relevance_basis_check',
      sql`${table.relevanceBasis} in ('quoted', 'record_activity', 'default')`,
    ),
    // The words of an office, those of its title, the title's band and the state, so that the titles
    // that hold little beside a word are read first, and those of one state alone.
    index('offices_search')
      .using(
        'gin',
        table.search,
        titleWordsSql(sql`${table.search}`),
        officeFacetsSql(sql`${table.title}`, sql`${table.state}`),
      )
      .where(sql`${table.retiredAt} is null`),
    // Trigrams, title and id in one index, so the titles near a typed word are ranked without the table.
    index('offices_title_near')
      .using('gist', table.title.op('gist_trgm_ops'))
      .where(sql`${table.retiredAt} is null`),
    index('offices_district').on(table.districtId),
    index('offices_jurisdiction').on(table.jurisdictionId),
    index('offices_office_type').on(table.officeTypeId),
    index('offices_state_rank')
      .on(table.state, table.rankBase.desc().nullsLast(), table.id)
      .where(sql`${table.retiredAt} is null`),
    index('offices_state_spt')
      .on(
        table.state,
        sql`(${table.scale} * ${table.pivot} * ${table.termFactor}) desc nulls last`,
        table.id,
      )
      .where(sql`${table.retiredAt} is null`),
    index('offices_state_ease')
      .on(table.state, table.ease.desc().nullsLast(), table.id)
      .where(sql`${table.retiredAt} is null`),
    index('offices_state_pay')
      .on(table.state, table.payAnnualCents.desc().nullsLast(), table.id)
      .where(sql`${table.retiredAt} is null`),
    index('offices_state_deadline')
      .on(table.state, table.nextFilingDeadline, table.id)
      .where(sql`${table.retiredAt} is null and ${table.nextFilingDeadline} is not null`),
    index('offices_state_pay_sort')
      .on(table.state, table.paySortCents.desc().nullsLast(), table.id)
      .where(sql`${table.retiredAt} is null`),
    index('offices_state_pay_term')
      .on(table.state, table.termPayCents.desc().nullsLast(), table.id)
      .where(sql`${table.retiredAt} is null`),
    index('offices_state_pay_hourly')
      .on(table.state, table.effectiveHourlyCents.desc().nullsLast(), table.id)
      .where(sql`${table.retiredAt} is null`),
    index('offices_state_overall')
      .on(table.state, table.overallBase.desc().nullsLast(), table.id)
      .where(sql`${table.retiredAt} is null and not ${table.placeholder}`),
    // Every column a filtered office list sorts and filters by, so the list reads this index alone.
    index('offices_list')
      .on(
        table.state,
        table.id,
        table.officeTypeId,
        table.jurisdictionId,
        table.districtId,
        table.rankBase,
        table.overallBase,
        table.scale,
        table.pivot,
        table.termFactor,
        table.ease,
        table.paySortCents,
        table.termPayCents,
        table.effectiveHourlyCents,
        table.nextFilingDeadline,
        table.payAnnualCents,
        table.fitsDayJob,
        table.hoursPerWeek,
      )
      .where(sql`${table.retiredAt} is null and not ${table.placeholder}`),
    // The few offices with a vacant seat, which the open-seat rule starts from.
    index('offices_vacant')
      .on(table.id)
      .where(sql`${table.vacantSeatsUpNext} >= 1`),
  ],
);

export type OfficeRow = typeof offices.$inferSelect;
export type NewOfficeRow = typeof offices.$inferInsert;

/** Which powers an office holds and how strongly: 3 decides, 2 shares, 1 indirect. */
export const officePowers = pgTable(
  'office_powers',
  {
    officeId: uuid('office_id').notNull(),
    powerId: text('power_id').notNull(),
    relevance: smallint('relevance').notNull(),
    quote: text('quote'),
    sourceUrl: text('source_url'),
    confidence: text('confidence').notNull(),
    checkedAt: timestamp('checked_at', { withTimezone: true, mode: 'date' }),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ name: 'office_powers_pkey', columns: [table.officeId, table.powerId] }),
    foreignKey({
      name: 'office_powers_office_id_fkey',
      columns: [table.officeId],
      foreignColumns: [offices.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'office_powers_power_id_fkey',
      columns: [table.powerId],
      foreignColumns: [powers.id],
    }),
    check('office_powers_relevance_check', sql`${table.relevance} between 1 and 3`),
    check('office_powers_confidence_check', sql`${table.confidence} in ('high', 'medium', 'low')`),
    check('office_powers_source_url_check', sql`${table.sourceUrl} like 'https://%'`),
    index('office_powers_power').on(table.powerId, table.relevance.desc().nullsFirst()),
  ],
);

export type OfficePowerRow = typeof officePowers.$inferSelect;
export type NewOfficePowerRow = typeof officePowers.$inferInsert;

/** The places in which the first offices of a power are kept: the nation, or one state by its code. */
export const NATION_SCOPE = 'nation';

/**
 * The first offices that hold a power, in the nation and in each state, in the order a search lists
 * them. Made from `office_powers` and the stored scores at the end of each scoring run, so a search
 * reads these rows and not every office that holds the power. Every row can be made again.
 * `rankBase` is the place in that order, -1 for the first.
 */
export const officePowerTops = pgTable(
  'office_power_tops',
  {
    scope: text('scope').notNull(),
    powerId: text('power_id').notNull(),
    officeId: uuid('office_id').notNull(),
    relevance: smallint('relevance').notNull(),
    level: text('level').notNull(),
    rankBase: numeric('rank_base'),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({
      name: 'office_power_tops_pkey',
      columns: [table.scope, table.powerId, table.officeId],
    }),
    foreignKey({
      name: 'office_power_tops_office_id_fkey',
      columns: [table.officeId],
      foreignColumns: [offices.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'office_power_tops_power_id_fkey',
      columns: [table.powerId],
      foreignColumns: [powers.id],
    }),
    check('office_power_tops_scope_check', sql`${table.scope} ~ '^([A-Z]{2}|nation)$'`),
    // An office removed takes its rows here with it.
    index('office_power_tops_office').on(table.officeId),
  ],
);

/**
 * The first offices of the office list for someone who named no place, issue or filter, by place:
 * the strongest, with few of one state and of one kind in any page. Made from the stored scores at the
 * end of each scoring run; without a row the list keeps the order of the scores.
 */
export const officeOpeningOrder = pgTable(
  'office_opening_order',
  {
    place: integer('place').notNull(),
    officeId: uuid('office_id').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ name: 'office_opening_order_pkey', columns: [table.place] }),
    foreignKey({
      name: 'office_opening_order_office_id_fkey',
      columns: [table.officeId],
      foreignColumns: [offices.id],
    }).onDelete('cascade'),
    check('office_opening_order_place_check', sql`${table.place} > 0`),
    // An office removed takes its place with it, and the list after these leaves them out.
    index('office_opening_order_office').on(table.officeId),
  ],
);

/**
 * The offices a load changed something of that scoring reads, until J-score.offices has scored them
 * (T-offices_to_score, D-1140). It is the waiting list itself, so lists of several loads are one and a
 * job that is dropped or fails loses none. No foreign key: a row whose office is gone is only passed
 * over, and a load that names many offices then locks none of them.
 */
export const officesToScore = pgTable(
  'offices_to_score',
  {
    officeId: uuid('office_id').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [primaryKey({ name: 'offices_to_score_pkey', columns: [table.officeId] })],
);

/**
 * The same for someone who named one level of government and nothing else: the first offices of each
 * level, by place. Made with office_opening_order; a level without a row keeps the order of the scores.
 */
export const officeLevelOrder = pgTable(
  'office_level_order',
  {
    level: text('level').notNull(),
    place: integer('place').notNull(),
    officeId: uuid('office_id').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({
      name: 'office_level_order_pkey',
      columns: [table.level, table.place],
    }),
    foreignKey({
      name: 'office_level_order_office_id_fkey',
      columns: [table.officeId],
      foreignColumns: [offices.id],
    }).onDelete('cascade'),
    check('office_level_order_place_check', sql`${table.place} > 0`),
    check(
      'office_level_order_level_check',
      sql`${table.level} in ('federal', 'state', 'county', 'local', 'special')`,
    ),
    index('office_level_order_office').on(table.officeId),
  ],
);

/**
 * The offices that the first page of Explore is drawn from, in the order they are preferred: a bucket of
 * each issue (`issue:<id>`) and one of the offices with the most complete records (`complete`). The scoring
 * job rewrites them with the opening orders. Nothing in them is of a person.
 */
export const officeBucketOrder = pgTable(
  'office_bucket_order',
  {
    bucket: text('bucket').notNull(),
    place: integer('place').notNull(),
    officeId: uuid('office_id').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ name: 'office_bucket_order_pkey', columns: [table.bucket, table.place] }),
    foreignKey({
      name: 'office_bucket_order_office_id_fkey',
      columns: [table.officeId],
      foreignColumns: [offices.id],
    }).onDelete('cascade'),
    check('office_bucket_order_place_check', sql`${table.place} > 0`),
    check(
      'office_bucket_order_bucket_check',
      sql`${table.bucket} = 'complete' or ${table.bucket} ~ '^issue:[a-z0-9]+(-[a-z0-9]+)*$'`,
    ),
    index('office_bucket_order_office').on(table.officeId),
  ],
);

/**
 * The day of the next vote on an office (the shared nextVoteOf), one row per live office that has one:
 * what a list and the map's tiles filter by. Each scoring run makes it again. The day may have passed
 * since the last run, so every reader compares it with the office's own day.
 */
export const officeNextVotes = pgTable(
  'office_next_votes',
  {
    officeId: uuid('office_id').notNull(),
    voteOn: date('vote_on', { mode: 'string' }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ name: 'office_next_votes_pkey', columns: [table.officeId] }),
    foreignKey({
      name: 'office_next_votes_office_id_fkey',
      columns: [table.officeId],
      foreignColumns: [offices.id],
    }).onDelete('cascade'),
    index('office_next_votes_day').on(table.voteOn, table.officeId),
  ],
);

/**
 * An office's pay for one year and period, as a source states it (T-office_pay_years, D-1024).
 * Loaded from the bundle's office_pay_years file and replaced with its office by each load: a year
 * the file no longer holds is deleted. The office's own pay columns stay its current pay.
 */
export const officePayYears = pgTable(
  'office_pay_years',
  {
    officeId: uuid('office_id').notNull(),
    year: smallint('year').notNull(),
    period: text('period').notNull(),
    amountCents: bigint('amount_cents', { mode: 'number' }).notNull(),
    basis: text('basis').notNull(),
    sourceUrl: text('source_url').notNull(),
    quote: text('quote').notNull(),
    checkedAt: timestamp('checked_at', { withTimezone: true, mode: 'date' }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({
      name: 'office_pay_years_pkey',
      columns: [table.officeId, table.year, table.period],
    }),
    foreignKey({
      name: 'office_pay_years_office_id_fkey',
      columns: [table.officeId],
      foreignColumns: [offices.id],
    }).onDelete('cascade'),
    check('office_pay_years_year_check', sql`${table.year} between 2000 and 2100`),
    check(
      'office_pay_years_period_check',
      sql`${table.period} in ('year', 'month', 'meeting', 'day')`,
    ),
    check('office_pay_years_amount_check', sql`${table.amountCents} >= 0`),
    check('office_pay_years_basis_check', sql`${table.basis} in ('statute', 'register')`),
    check('office_pay_years_source_url_check', sql`${table.sourceUrl} like 'https://%'`),
  ],
);

export type OfficePayYearRow = typeof officePayYears.$inferSelect;
export type NewOfficePayYearRow = typeof officePayYears.$inferInsert;

/**
 * An official phone, address, mailbox, hours, account, meeting link or contact page of a unit, one
 * of its bodies or one office (T-contact_points, D-1125). Loaded from the bundle's contact_points
 * file, whose own checks keep people out; retired, never deleted. No person is ever an owner. No value
 * of this table is logged.
 */
export const contactPoints = pgTable(
  'contact_points',
  {
    id: uuid('id').primaryKey(),
    sourceKey: text('source_key').notNull(),
    ownerKind: text('owner_kind').notNull(),
    /** The unit; set for a unit and a body, null for an office. */
    jurisdictionId: uuid('jurisdiction_id'),
    /** The type of the body's offices; set for a body alone. */
    officeTypeId: text('office_type_id'),
    /** Set for an office alone. */
    officeId: uuid('office_id'),
    kind: text('kind').notNull(),
    /** The value written again from its parts (contactPointSet), never as the file had it. */
    value: text('value').notNull(),
    /** A hash of each part of the value a takedown can name. */
    valueKeys: text('value_keys').array().notNull(),
    /** A code of CONTACT_DESKS; the app has its words. */
    desk: text('desk').notNull(),
    /** The source as the file gave it: read by the rules and by an admin, never sent to a visitor. */
    sourceUrl: text('source_url').notNull(),
    /** The source as it is shown: an address of known words, or its site's first page. */
    sourcePage: text('source_page').notNull(),
    checkedAt: date('checked_at', { mode: 'string' }).notNull(), // a day: the sources state no time
    confirmation: text('confirmation').notNull(),
    /** Set by a load whose rules refused the row or its value; no revert brings such a row back. */
    refusedAt: timestamp('refused_at', { withTimezone: true, mode: 'date' }),
    retiredAt: timestamp('retired_at', { withTimezone: true, mode: 'date' }),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'contact_points_jurisdiction_id_fkey',
      columns: [table.jurisdictionId],
      foreignColumns: [jurisdictions.id],
    }),
    foreignKey({
      name: 'contact_points_office_type_id_fkey',
      columns: [table.officeTypeId],
      foreignColumns: [officeTypes.id],
    }),
    foreignKey({
      name: 'contact_points_office_id_fkey',
      columns: [table.officeId],
      foreignColumns: [offices.id],
    }),
    unique('contact_points_source_key_key').on(table.sourceKey),
    check(
      'contact_points_owner_check',
      sql`case ${table.ownerKind}
    when 'unit' then ${table.jurisdictionId} is not null and ${table.officeTypeId} is null and ${table.officeId} is null
    when 'body' then ${table.jurisdictionId} is not null and ${table.officeTypeId} is not null and ${table.officeId} is null
    when 'office' then ${table.jurisdictionId} is null and ${table.officeTypeId} is null and ${table.officeId} is not null
    else false end`,
    ),
    check(
      'contact_points_kind_check',
      sql`${table.kind} in (
    'phone', 'postal_address', 'office_mailbox', 'hours', 'social_account', 'meeting_link', 'contact_page')`,
    ),
    check(
      'contact_points_confirmation_check',
      sql`${table.confirmation} in ('confirmed', 'single_source')`,
    ),
    check('contact_points_desk_check', sql`${table.desk} ~ '^[a-z]+(_[a-z]+)*$'`),
    check('contact_points_source_url_check', sql`${table.sourceUrl} like 'https://%'`),
    check('contact_points_source_page_check', sql`${table.sourcePage} like 'https://%'`),
    index('contact_points_office')
      .on(table.officeId)
      .where(sql`${table.retiredAt} is null and ${table.officeId} is not null`),
    index('contact_points_jurisdiction')
      .on(table.jurisdictionId, table.officeTypeId)
      .where(sql`${table.retiredAt} is null and ${table.jurisdictionId} is not null`),
  ],
);

export type ContactPointRow = typeof contactPoints.$inferSelect;
export type NewContactPointRow = typeof contactPoints.$inferInsert;

/** Derived: the highest relevance among an issue's powers that the office holds. */
export const officeIssues = pgTable(
  'office_issues',
  {
    officeId: uuid('office_id').notNull(),
    issueId: text('issue_id').notNull(),
    relevance: smallint('relevance').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ name: 'office_issues_pkey', columns: [table.officeId, table.issueId] }),
    foreignKey({
      name: 'office_issues_office_id_fkey',
      columns: [table.officeId],
      foreignColumns: [offices.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'office_issues_issue_id_fkey',
      columns: [table.issueId],
      foreignColumns: [issues.id],
    }),
    check('office_issues_relevance_check', sql`${table.relevance} between 1 and 3`),
    // It also holds office_id, so an issue's offices are weighed from this index alone. In
    // office_issues_list the relevance would draw the read of one office's issues from the primary key.
    index('office_issues_issue').on(table.issueId, table.relevance.desc().nullsFirst()),
    index('office_issues_list').on(table.issueId, table.officeId),
  ],
);

export type OfficeIssueRow = typeof officeIssues.$inferSelect;
export type NewOfficeIssueRow = typeof officeIssues.$inferInsert;

/**
 * One contest for an office on a date, with its headline filing window (T-elections). The five
 * headline columns are written only by L-headline-deadline.
 */
export const elections = pgTable(
  'elections',
  {
    id: uuid('id').primaryKey(),
    sourceKey: text('source_key').notNull(),
    officeId: uuid('office_id').notNull(),
    electionDate: date('election_date', { mode: 'string' }).notNull(),
    kind: text('kind').notNull(),
    party: text('party'),
    filingOpens: date('filing_opens', { mode: 'string' }),
    filingDeadline: date('filing_deadline', { mode: 'string' }),
    filingDeadlineTime: time('filing_deadline_time'),
    petitionDue: date('petition_due', { mode: 'string' }),
    deadlineBasis: text('deadline_basis'),
    deadlineConflict: jsonb('deadline_conflict').$type<unknown[]>(),
    turnoutClass: text('turnout_class').notNull(),
    electsOutright: boolean('elects_outright'), // the rules' ContestOut.electsOutright; null when they give none (D-1016 A3)
    fieldMeta: jsonb('field_meta').$type<Record<string, unknown>>().notNull().default({}),
    retiredAt: timestamp('retired_at', { withTimezone: true, mode: 'date' }),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table): PgTableExtraConfigValue[] => [
    foreignKey({
      name: 'elections_office_id_fkey',
      columns: [table.officeId],
      foreignColumns: [offices.id],
    }).onDelete('cascade'),
    unique('elections_source_key_key').on(table.sourceKey),
    unique('elections_contest_key')
      .on(table.officeId, table.electionDate, table.kind, table.party)
      .nullsNotDistinct(),
    // The votes that choose who holds the office and have a stated day, for storedVoteStandsSql.
    index('elections_votes')
      .on(table.officeId, table.electionDate)
      .where(
        sql`${table.retiredAt} is null and ${table.kind} in ('primary', 'general', 'primary_runoff', 'general_runoff', 'special') and jsonb_typeof(${table.fieldMeta} -> 'election_date') = 'object'`,
      ),
    check(
      'elections_kind_check',
      sql`${table.kind} in ('primary', 'general', 'primary_runoff', 'general_runoff', 'special', 'retention')`,
    ),
    check('elections_party_check', sql`${table.party} ~ '^[a-z][a-z0-9_]{0,39}$'`),
    check(
      'elections_deadline_basis_check',
      sql`${table.deadlineBasis} in ('computed', 'scraped', 'both')`,
    ),
    check(
      'elections_turnout_class_check',
      sql`${table.turnoutClass} in ('presidential_general', 'midterm_general', 'odd_year_general', 'primary', 'standalone_local', 'odd_year_statewide', 'spring_local', 'spring_with_presidential_primary', 'runoff')`,
    ),
    check('elections_filing_window_check', sql`${table.filingOpens} <= ${table.filingDeadline}`),
    check('elections_filing_deadline_check', sql`${table.filingDeadline} <= ${table.electionDate}`),
    index('elections_deadline').on(table.filingDeadline),
    index('elections_date').on(table.electionDate),
    index('elections_opens')
      .on(table.filingOpens)
      .where(sql`${table.filingOpens} is not null`),
  ],
);

export type ElectionRow = typeof elections.$inferSelect;
export type NewElectionRow = typeof elections.$inferInsert;

/** One filing window per way onto the ballot for an election (D-081, D-330). */
export const filingTracks = pgTable(
  'filing_tracks',
  {
    id: uuid('id').primaryKey(),
    sourceKey: text('source_key').notNull(),
    electionId: uuid('election_id').notNull(),
    track: text('track').notNull(),
    opensOn: date('opens_on', { mode: 'string' }),
    /** `not_set_by_law`: the law names no first day to file; null where nothing says so. */
    openingBasis: text('opening_basis'),
    closesOn: date('closes_on', { mode: 'string' }),
    closesTime: time('closes_time'),
    petitionOpens: date('petition_opens', { mode: 'string' }),
    petitionDue: date('petition_due', { mode: 'string' }),
    feeCents: bigint('fee_cents', { mode: 'number' }),
    signatures: integer('signatures'),
    whereToFile: text('where_to_file'),
    basis: text('basis').notNull(),
    sourceUrl: text('source_url'),
    quote: text('quote'),
    ruleCitation: text('rule_citation'),
    confidence: text('confidence').notNull(),
    checkedAt: timestamp('checked_at', { withTimezone: true, mode: 'date' }).notNull(),
    fieldMeta: jsonb('field_meta').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'filing_tracks_election_id_fkey',
      columns: [table.electionId],
      foreignColumns: [elections.id],
    }).onDelete('cascade'),
    unique('filing_tracks_source_key_key').on(table.sourceKey),
    unique('filing_tracks_track_key').on(table.electionId, table.track),
    check(
      'filing_tracks_track_check',
      sql`${table.track} in ('party_primary', 'independent', 'nonpartisan', 'write_in', 'incumbent')`,
    ),
    check('filing_tracks_basis_check', sql`${table.basis} in ('computed', 'scraped', 'both')`),
    check('filing_tracks_confidence_check', sql`${table.confidence} in ('high', 'medium', 'low')`),
    check(
      'filing_tracks_opening_basis_check',
      sql`${table.openingBasis} in ('date', 'not_set_by_law')`,
    ),
    check('filing_tracks_window_check', sql`${table.opensOn} <= ${table.closesOn}`),
    check('filing_tracks_source_url_check', sql`${table.sourceUrl} like 'https://%'`),
    index('filing_tracks_closes')
      .on(table.closesOn)
      .where(sql`${table.closesOn} is not null`),
  ],
);

export type FilingTrackRow = typeof filingTracks.$inferSelect;
export type NewFilingTrackRow = typeof filingTracks.$inferInsert;

/** Past results per office, date, stage, party and seat (T-results). A load removes a row only where its contest comes back seat by seat. */
export const results = pgTable(
  'results',
  {
    id: uuid('id').primaryKey(),
    sourceKey: text('source_key').notNull(),
    officeId: uuid('office_id').notNull(),
    electionId: uuid('election_id'),
    electionDate: date('election_date', { mode: 'string' }).notNull(),
    kind: text('kind').notNull(),
    party: text('party'),
    /** The seat of a board that filled more than one in contests of their own that day; else null. */
    seat: text('seat'),
    turnoutClass: text('turnout_class').notNull(),
    totalVotes: integer('total_votes'),
    winnerVotes: integer('winner_votes'),
    marginVotes: integer('margin_votes'),
    contested: boolean('contested'),
    yesVotes: integer('yes_votes'),
    noVotes: integer('no_votes'),
    retained: boolean('retained'),
    candidates: jsonb('candidates').$type<unknown[]>(),
    certified: boolean('certified').notNull().default(false),
    sourceUrl: text('source_url'),
    checkedAt: timestamp('checked_at', { withTimezone: true, mode: 'date' }),
    takesOfficeOn: date('takes_office_on', { mode: 'string' }),
    takesOfficeBasis: text('takes_office_basis'),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'results_office_id_fkey',
      columns: [table.officeId],
      foreignColumns: [offices.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'results_election_id_fkey',
      columns: [table.electionId],
      foreignColumns: [elections.id],
    }).onDelete('set null'),
    unique('results_source_key_key').on(table.sourceKey),
    unique('results_contest_key')
      .on(table.officeId, table.electionDate, table.kind, table.party, table.seat)
      .nullsNotDistinct(),
    check(
      'results_kind_check',
      sql`${table.kind} in ('primary', 'general', 'primary_runoff', 'general_runoff', 'special', 'retention')`,
    ),
    check(
      'results_turnout_class_check',
      sql`${table.turnoutClass} in ('presidential_general', 'midterm_general', 'odd_year_general', 'primary', 'standalone_local', 'odd_year_statewide', 'spring_local', 'spring_with_presidential_primary', 'runoff')`,
    ),
    check('results_party_check', sql`${table.party} ~ '^[a-z][a-z0-9_]{0,39}$'`),
    check(
      'results_retention_check',
      sql`${table.kind} = 'retention' or (${table.yesVotes} is null and ${table.noVotes} is null and ${table.retained} is null)`,
    ),
    check('results_source_url_check', sql`${table.sourceUrl} like 'https://%'`),
    check(
      'results_takes_office_basis_check',
      sql`${table.takesOfficeBasis} in ('cited_term_start', 'window_start', 'unknown_start')`,
    ),
    check(
      'results_takes_office_on_check',
      sql`(${table.takesOfficeOn} is not null) = (${table.takesOfficeBasis} is not distinct from 'cited_term_start')`,
    ),
    index('results_date').on(table.electionDate.desc().nullsFirst()),
    index('results_election')
      .on(table.electionId)
      .where(sql`${table.electionId} is not null`),
  ],
);

export type ResultRow = typeof results.$inferSelect;
export type NewResultRow = typeof results.$inferInsert;

/**
 * The state contests (and Maine's and Nebraska's district contests) of a presidential election,
 * for the President and for the Vice President (T-elector_contests, D-943). Written only by the
 * bundle load, upserted by id and never removed by a load, like results.
 */
export const electorContests = pgTable(
  'elector_contests',
  {
    id: uuid('id').primaryKey(),
    sourceKey: text('source_key').notNull(),
    officeId: uuid('office_id').notNull(),
    electionId: uuid('election_id'),
    electionDate: date('election_date', { mode: 'string' }).notNull(),
    state: char('state', { length: 2 }).notNull(),
    unit: text('unit').notNull(),
    allocation: text('allocation').notNull(),
    electoralVotes: integer('electoral_votes').notNull(),
    totalVotes: integer('total_votes'),
    winnerVotes: integer('winner_votes'),
    marginVotes: integer('margin_votes'),
    candidates: jsonb('candidates').$type<unknown[]>(),
    certified: boolean('certified').notNull().default(false),
    ballotTracks: jsonb('ballot_tracks').$type<unknown[]>(),
    sourceUrl: text('source_url'),
    checkedAt: timestamp('checked_at', { withTimezone: true, mode: 'date' }),
    fieldMeta: jsonb('field_meta').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'elector_contests_office_id_fkey',
      columns: [table.officeId],
      foreignColumns: [offices.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'elector_contests_election_id_fkey',
      columns: [table.electionId],
      foreignColumns: [elections.id],
    }).onDelete('set null'),
    unique('elector_contests_source_key_key').on(table.sourceKey),
    unique('elector_contests_contest_key').on(
      table.officeId,
      table.electionDate,
      table.state,
      table.unit,
    ),
    check(
      'elector_contests_unit_check',
      sql`${table.unit} = 'state' or ${table.unit} ~ '^cd:[0-9]{1,2}$'`,
    ),
    check(
      'elector_contests_allocation_check',
      sql`${table.allocation} in ('statewide', 'district')`,
    ),
    check('elector_contests_electoral_votes_check', sql`${table.electoralVotes} between 1 and 60`),
    check('elector_contests_state_check', sql`${table.state} ~ '^[A-Z]{2}$'`),
    check('elector_contests_source_url_check', sql`${table.sourceUrl} like 'https://%'`),
    index('elector_contests_election')
      .on(table.electionId)
      .where(sql`${table.electionId} is not null`),
  ],
);

export type ElectorContestRow = typeof electorContests.$inferSelect;
export type NewElectorContestRow = typeof electorContests.$inferInsert;

/**
 * Official candidate forms from public sources, with their hashes and tested field maps
 * (T-forms). A `fillable` form needs a field map; nothing a runner types into a form is stored.
 */
export const forms = pgTable(
  'forms',
  {
    id: uuid('id').primaryKey(),
    sourceKey: text('source_key').notNull(),
    state: char('state', { length: 2 }).notNull(),
    officeTypeId: text('office_type_id'),
    jurisdictionId: uuid('jurisdiction_id'),
    kind: text('kind').notNull(),
    ballotLine: text('ballot_line'),
    title: text('title').notNull(),
    sourceUrl: text('source_url').notNull(),
    objectKey: text('object_key').notNull(),
    sha256: text('sha256').notNull(),
    fieldMap: jsonb('field_map').$type<Record<string, unknown>>(),
    status: text('status').notNull(),
    checkByHand: boolean('check_by_hand').notNull().default(false),
    checkedAt: timestamp('checked_at', { withTimezone: true, mode: 'date' }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'forms_office_type_id_fkey',
      columns: [table.officeTypeId],
      foreignColumns: [officeTypes.id],
    }),
    foreignKey({
      name: 'forms_jurisdiction_id_fkey',
      columns: [table.jurisdictionId],
      foreignColumns: [jurisdictions.id],
    }),
    unique('forms_source_key_key').on(table.sourceKey),
    check('forms_state_check', sql`${table.state} ~ '^[A-Z]{2}$'`),
    check(
      'forms_kind_check',
      sql`${table.kind} in ('declaration', 'petition', 'finance_registration', 'other')`,
    ),
    check('forms_status_check', sql`${table.status} in ('fillable', 'link_only')`),
    check(
      'forms_ballot_line_check',
      sql`${table.ballotLine} ~ '^(party:[a-z][a-z0-9_]{0,39}|independent|write_in)$'`,
    ),
    check('forms_source_url_check', sql`${table.sourceUrl} like 'https://%'`),
    check('forms_sha256_check', sql`${table.sha256} ~ '^[0-9a-f]{64}$'`),
    check(
      'forms_field_map_check',
      sql`${table.status} = 'link_only' or ${table.fieldMap} is not null`,
    ),
    index('forms_lookup').on(table.state, table.officeTypeId),
    index('forms_jurisdiction')
      .on(table.jurisdictionId)
      .where(sql`${table.jurisdictionId} is not null`),
    index('forms_object_key').on(table.objectKey),
  ],
);

export type FormRow = typeof forms.$inferSelect;
export type NewFormRow = typeof forms.$inferInsert;

/** Words that widen a search query (T-search_synonyms). `term` is lower case. */
export const searchSynonyms = pgTable('search_synonyms', {
  term: text('term').primaryKey(),
  expandsTo: text('expands_to').array().notNull(),
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
});

export type SearchSynonymRow = typeof searchSynonyms.$inferSelect;
export type NewSearchSynonymRow = typeof searchSynonyms.$inferInsert;

/**
 * Every word that an office's `search` holds, as the text search stores it: a misspelled word is
 * corrected from these, and a typed word that is not here is in no office. L-office-search adds the words
 * of the offices it writes; a word is never removed, and one that no office holds finds nothing.
 */
export const searchWords = pgTable(
  'search_words',
  {
    word: text('word').primaryKey(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [index('search_words_near').using('gin', table.word.op('gin_trgm_ops'))],
);

/**
 * Ease and its inputs as they stood when filing closed for an election, kept to calibrate the
 * scores (T-office_score_snapshots). One row per office and election.
 */
export const officeScoreSnapshots = pgTable(
  'office_score_snapshots',
  {
    officeId: uuid('office_id').notNull(),
    electionId: uuid('election_id').notNull(),
    takenOn: date('taken_on', { mode: 'string' }).notNull(),
    ease: numeric('ease'),
    easeInputs: jsonb('ease_inputs').$type<unknown[]>(),
    votesToWin: integer('votes_to_win'),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({
      name: 'office_score_snapshots_pkey',
      columns: [table.officeId, table.electionId],
    }),
    foreignKey({
      name: 'office_score_snapshots_office_id_fkey',
      columns: [table.officeId],
      foreignColumns: [offices.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'office_score_snapshots_election_id_fkey',
      columns: [table.electionId],
      foreignColumns: [elections.id],
    }).onDelete('cascade'),
  ],
);

export type OfficeScoreSnapshotRow = typeof officeScoreSnapshots.$inferSelect;
export type NewOfficeScoreSnapshotRow = typeof officeScoreSnapshots.$inferInsert;

/**
 * The campaign-finance reports the candidates of an office level in a state file, with their due
 * dates (T-finance_report_deadlines). Loaded from bundles; retired, never deleted. `calendar_agrees`
 * false keeps both values (D-944).
 */
export const financeReportDeadlines = pgTable(
  'finance_report_deadlines',
  {
    id: uuid('id').primaryKey(),
    sourceKey: text('source_key').notNull(),
    state: text('state').notNull(),
    level: text('level').notNull(),
    officeTypeIds: text('office_type_ids').array(),
    electionDate: date('election_date', { mode: 'string' }),
    electionKind: text('election_kind'),
    ruleId: text('rule_id').notNull(),
    name: text('name').notNull(),
    dueOn: date('due_on', { mode: 'string' }).notNull(),
    periodStart: date('period_start', { mode: 'string' }),
    periodEnd: date('period_end', { mode: 'string' }),
    filedWith: text('filed_with').notNull(),
    agencyName: text('agency_name'),
    citation: text('citation').notNull(),
    sourceUrl: text('source_url').notNull(),
    quote: text('quote'),
    calendarSourceUrl: text('calendar_source_url'),
    calendarAgrees: boolean('calendar_agrees'),
    fieldMeta: jsonb('field_meta').$type<Record<string, unknown>>().notNull().default({}),
    checkedAt: timestamp('checked_at', { withTimezone: true, mode: 'date' }).notNull(),
    retiredAt: timestamp('retired_at', { withTimezone: true, mode: 'date' }),
  },
  (table) => [
    unique('finance_report_deadlines_source_key_key').on(table.sourceKey),
    check(
      'finance_report_deadlines_level_check',
      sql`${table.level} in ('federal', 'state', 'county', 'local')`,
    ),
    check(
      'finance_report_deadlines_filed_with_check',
      sql`${table.filedWith} in ('fec', 'state_agency', 'local_filing_officer')`,
    ),
    check('finance_report_deadlines_source_url_check', sql`${table.sourceUrl} like 'https://%'`),
    check(
      'finance_report_deadlines_calendar_url_check',
      sql`${table.calendarSourceUrl} is null or ${table.calendarSourceUrl} like 'https://%'`,
    ),
    check(
      'finance_report_deadlines_election_check',
      sql`(${table.electionDate} is null) = (${table.electionKind} is null)`,
    ),
    index('finance_report_deadlines_state_due')
      .on(table.state, table.dueOn)
      .where(sql`${table.retiredAt} is null`),
  ],
);

export type FinanceReportDeadlineRow = typeof financeReportDeadlines.$inferSelect;
export type NewFinanceReportDeadlineRow = typeof financeReportDeadlines.$inferInsert;

/**
 * A campaign's website and its own donate and volunteer links, read on an official filing or on the
 * campaign's own page (T-campaign_links). Loaded from bundles; retired, never deleted. Never written
 * to people.website, donate_url or volunteer_url.
 */
export const campaignLinks = pgTable(
  'campaign_links',
  {
    id: uuid('id').primaryKey(),
    sourceKey: text('source_key').notNull(),
    personId: uuid('person_id').notNull(),
    candidacyId: uuid('candidacy_id'),
    kind: text('kind').notNull(),
    url: text('url').notNull(),
    sourceKind: text('source_kind').notNull(),
    sourceUrl: text('source_url').notNull(),
    reachable: boolean('reachable'),
    fieldMeta: jsonb('field_meta').$type<Record<string, unknown>>().notNull().default({}),
    checkedAt: timestamp('checked_at', { withTimezone: true, mode: 'date' }).notNull(),
    retiredAt: timestamp('retired_at', { withTimezone: true, mode: 'date' }),
  },
  (table) => [
    foreignKey({
      name: 'campaign_links_person_id_fkey',
      columns: [table.personId],
      foreignColumns: [people.id],
    }),
    foreignKey({
      name: 'campaign_links_candidacy_id_fkey',
      columns: [table.candidacyId],
      foreignColumns: [candidacies.id],
    }),
    unique('campaign_links_source_key_key').on(table.sourceKey),
    check('campaign_links_kind_check', sql`${table.kind} in ('website', 'donate', 'volunteer')`),
    check(
      'campaign_links_source_kind_check',
      sql`${table.sourceKind} in ('fec_form1', 'state_list', 'state_finance', 'campaign_site')`,
    ),
    check('campaign_links_url_check', sql`${table.url} like 'https://%'`),
    check('campaign_links_source_url_check', sql`${table.sourceUrl} like 'https://%'`),
    index('campaign_links_person')
      .on(table.personId)
      .where(sql`${table.retiredAt} is null`),
    index('campaign_links_candidacy')
      .on(table.candidacyId)
      .where(sql`${table.retiredAt} is null`),
  ],
);

export type CampaignLinkRow = typeof campaignLinks.$inferSelect;
export type NewCampaignLinkRow = typeof campaignLinks.$inferInsert;
