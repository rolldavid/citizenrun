import { z } from 'zod';
import {
  BallotLineSchema,
  ConfidenceSchema,
  ElectionKindSchema,
  FieldMetaMapSchema,
  Hex64Schema,
  HolderMetaMapSchema,
  IanaZoneSchema,
  IsoDateSchema,
  IsoInstantSchema,
  LevelSchema,
  LocalTimeSchema,
  OpeningBasisSchema,
  PartySchema,
  RefIdSchema,
  RelPathSchema,
  SafeUrlSchema,
  SlugSchema,
  SourceKeySchema,
  StateCodeSchema,
  TrackSchema,
  TurnoutClassSchema,
  text,
} from './common.ts';
import type { FieldMetaRow } from './common.ts';
import { BHolderRoleSchema, HOLDER_ROLES_MAX } from './holder-roles.ts';
import { BSeatOutcomeSchema, SEAT_OUTCOMES_MAX } from './seat-outcome.ts';
import { BUnnamedSeatSchema, UNNAMED_SEATS_MAX } from './unnamed-seats.ts';
import { BNoDateSchema } from './no-date.ts';

/** A value is proved by an entry with a source URL; no value, no entry. */
function sourced(
  value: string | number | null | undefined,
  proof: FieldMetaRow | undefined,
): boolean {
  if (value === null || value === undefined) {
    return proof === undefined;
  }
  return proof !== undefined && proof.source_url !== null;
}

/** What a unit's budget figure is (T-jurisdictions). */
export const BUDGET_BASES = [
  'census_total_expenditure',
  'school_total_expenditure',
  'adopted_budget',
  'state_report',
] as const;
export type BudgetBasis = (typeof BUDGET_BASES)[number];

const BJurisdictionObject = z.strictObject({
  source_key: SourceKeySchema,
  kind: z.enum([
    'state',
    'county',
    'city',
    'township',
    'school_district',
    'special_district',
    'coop',
    'party',
    'nation', // D-943: the one row nation:US, which the President and Vice President belong to
  ]),
  name: text(200),
  state: StateCodeSchema,
  census_id: z
    .string()
    .regex(/^\d{6}$/)
    .nullable(),
  parent_key: SourceKeySchema.nullable(),
  population: z.int().min(0).nullable(),
  website: SafeUrlSchema.nullable(),
  timezone: IanaZoneSchema.nullable(),
  budget_cents: z.int().min(0).nullable(),
  budget_year: z.int().min(1990).max(2100).nullable(),
  census_active: z.boolean().nullable(),
  label_lng: z.number().min(-180).max(180).nullable(), // jurisdictions.label_point; null with no exact boundary
  label_lat: z.number().min(-90).max(90).nullable(),
  // The government's full-time equivalent employment (Census ASPEP) and its survey year, with its
  // proof in field_meta. Optional so a row of an earlier revision, or one with neither, still parses.
  government_employees_fte: z.int().min(0).nullable().optional(),
  government_employees_year: z.int().min(1990).max(2100).nullable().optional(),
  // D-1111: the last day of a government that ended, and the government that took its place, each
  // with its proof in field_meta. A unit merely absent from an edition is not ended.
  ended_on: IsoDateSchema.nullable().optional(),
  successor_key: SourceKeySchema.nullable().optional(),
  // D-1140: the .gov name registered to the county the unit lies in, by FIPS code: a second site that
  // proves an official contact. Never shown, and never the unit's own site.
  county_gov_site: z
    .string()
    .regex(/^https:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.gov\/$/)
    .nullable()
    .optional(),
  // What budget_cents is: a census figure of what the unit or its schools spent, a budget the unit
  // adopted, or a figure of the state's own finance report. Null when not said.
  budget_basis: z.enum(BUDGET_BASES).nullable().optional(),
  field_meta: FieldMetaMapSchema,
});
export const BJurisdictionSchema = BJurisdictionObject.refine(
  (j) =>
    j.government_employees_fte === null || j.government_employees_fte === undefined
      ? (j.government_employees_year ?? null) === null &&
        j.field_meta.government_employees_fte === undefined
      : (j.government_employees_year ?? null) !== null &&
        j.field_meta.government_employees_fte !== undefined,
  'a government_employees_fte needs its year and its proof in field_meta, and a null one neither',
)
  .refine(
    (j) =>
      sourced(j.ended_on, j.field_meta.ended_on) &&
      sourced(j.successor_key, j.field_meta.successor_key),
    'an ended_on or successor_key needs its proof with a source URL in field_meta, and a null one no proof',
  )
  .refine(
    (j) =>
      (j.successor_key ?? null) === null ||
      ((j.ended_on ?? null) !== null && j.successor_key !== j.source_key),
    'a successor_key names another government, and only for one that ended',
  )
  .refine(
    (j) => (j.budget_basis ?? null) === null || j.budget_cents !== null,
    'a budget_basis only beside a budget_cents',
  );
export type BJurisdiction = z.infer<typeof BJurisdictionSchema>;

export const BDistrictSchema = z.strictObject({
  source_key: SourceKeySchema,
  jurisdiction_key: SourceKeySchema,
  name: text(200),
  level: LevelSchema,
  geometry_quality: z.enum(['exact', 'parent_fallback', 'county_approx']),
  geom_hash: Hex64Schema, // equals the geometry row's geom_hash
  population: z.int().min(0).nullable(),
  population_18: z.int().min(0).nullable(),
  lean: z.number().min(-100).max(100).nullable(),
  lean_basis: z.enum(['precinct', 'county', 'precinct_2020_county_swing']).nullable(),
  field_meta: FieldMetaMapSchema,
});
export type BDistrict = z.infer<typeof BDistrictSchema>;

export const BDistrictFallbackSchema = z.strictObject({
  source_key: SourceKeySchema, // '<district key>|<via district key>'
  district_key: SourceKeySchema, // geometry_quality is not 'exact'
  via_district_key: SourceKeySchema, // geometry_quality is 'exact'
});
export type BDistrictFallback = z.infer<typeof BDistrictFallbackSchema>;

/** Registered voters of one district on one date from one basis (B-district_registrations, D-942): a full bundle only. */
export const BDistrictRegistrationSchema = z
  .strictObject({
    source_key: SourceKeySchema, // '<district key>|<as_of>|<basis>'
    district_key: SourceKeySchema,
    as_of: IsoDateSchema,
    registered: z.int().min(0),
    active: z.int().min(0).nullable(),
    basis: z.enum(['state_statistics', 'eavs']),
    source_url: SafeUrlSchema,
    quote: text(500).nullable(),
    checked_at: IsoInstantSchema,
  })
  .refine((r) => r.active === null || r.active <= r.registered, 'active above registered') // district_registrations_counts_check
  .refine(
    (r) => r.source_key === `${r.district_key}|${r.as_of}|${r.basis}`,
    'source_key is <district key>|<as_of>|<basis>',
  );
export type BDistrictRegistration = z.infer<typeof BDistrictRegistrationSchema>;

export const BGeometrySchema = z.strictObject({
  source_key: SourceKeySchema, // the district key
  lookup_wkb: z
    .string()
    .regex(/^[0-9a-f]+$/)
    .max(100_000_000)
    .nullable(), // published shape; exact districts only
  display_wkb: z
    .string()
    .regex(/^[0-9a-f]+$/)
    .max(50_000_000)
    .nullable(), // land-clipped, ~10 m; exact districts only
  label_point: z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)]).nullable(),
  outline_svg: z
    .string()
    .max(20_000)
    .regex(/^[MLHVZmlhvz0-9 ,.-]+$/)
    .nullable(), // districts_outline_svg_check
  outline_bbox: z.tuple([z.number(), z.number(), z.number(), z.number()]).nullable(),
  geom_hash: Hex64Schema,
});
export type BGeometry = z.infer<typeof BGeometrySchema>;

export const BZipCentroidSchema = z.strictObject({
  source_key: z.string().regex(/^zcta:\d{5}$/),
  zip: z.string().regex(/^\d{5}$/),
  state: StateCodeSchema,
  lng: z.number().min(-180).max(180),
  lat: z.number().min(-90).max(90),
});
export type BZipCentroid = z.infer<typeof BZipCentroidSchema>;

export const EligibilityItemSchema = z.strictObject({
  kind: z.enum([
    'min_age',
    'residency',
    'registered_voter',
    'party_member',
    'outside_employment_ban',
    'resign_to_run',
    'other',
  ]),
  value: text(300),
  quote: text(2000).nullable(),
  source_url: SafeUrlSchema.nullable(),
  confidence: ConfidenceSchema,
});
export type EligibilityItem = z.infer<typeof EligibilityItemSchema>;

/** An https link to a body's official page; never a person's contact detail, so no address may appear in it (D-1017). */
const BodyPageUrlSchema = SafeUrlSchema.refine(
  (u) => !u.includes('@') && !/%40/i.test(u),
  'a body page link holds no email address',
);

/** The office columns that link to the governing body's pages (D-1017). */
const BODY_PAGE_COLUMNS = ['body_page_url', 'contact_url'] as const;

/** A value proved by the page it was read on and the text there (a body page link by its link text, a pay minimum by the law's words); no value, no proof. */
function quoted(
  value: string | number | null | undefined,
  proof: FieldMetaRow | undefined,
): boolean {
  if (value === null || value === undefined) {
    return proof === undefined;
  }
  return proof !== undefined && proof.source_url !== null && proof.quote !== null;
}

/** Local authority that sets pay or delegated powers under state statute. */
export const LocalSetBySchema = z.enum([
  'governing_body',
  'town_board',
  'township_board',
  'council',
  'county_commission',
  'county_board',
  'school_board',
  'district_board',
  'voters',
  'town_meeting',
  'charter',
  'ordinance',
  'commission',
]);
export type LocalSetBy = z.infer<typeof LocalSetBySchema>;

/** True when any column of the pay minimum holds a value (D-1111). */
function hasPayMin(o: {
  pay_min_cents?: number | null | undefined;
  pay_min_period?: string | null | undefined;
  pay_min_annual_cents?: number | null | undefined;
}): boolean {
  return [o.pay_min_cents, o.pay_min_period, o.pay_min_annual_cents].some(
    (value) => (value ?? null) !== null,
  );
}

export const BOfficeSchema = z
  .strictObject({
    source_key: SlugSchema, // equals slug
    slug: SlugSchema,
    jurisdiction_key: SourceKeySchema,
    district_key: SourceKeySchema,
    office_type_id: RefIdSchema,
    title: text(200),
    placeholder: z.boolean(),
    // False when the office's existence is established by statute but its seat count varies locally.
    seat_count_known: z.boolean().optional(),
    seats: z.int().min(1).max(1000),
    body_size: z.int().min(1).max(1000).nullable(),
    seats_up_next: z.int().min(0).max(1000).nullable(),
    vacant_seats_up_next: z.int().min(0).max(1000).nullable(), // null until a source states it (PC-62)
    term_years: z.number().positive().max(15).nullable(),
    term_limit_terms: z.int().min(1).max(10).nullable(),
    partisan: z.boolean().nullable(),
    party_selection: z.enum(['primary_ballot', 'caucus', 'party_meeting']).nullable(), // party committee offices only (D-318, PC-64)
    electorate: z.int().min(0).nullable(),
    pay_annual_cents: z.int().min(0).nullable(),
    pay_kind: z.enum(['salary', 'stipend', 'per_meeting', 'none']).nullable(),
    pay_amount_cents: z.int().min(0).nullable(),
    pay_period: z.enum(['year', 'month', 'meeting', 'day']).nullable(),
    pay_change_note: text(500).nullable(),
    // D-942 O-C: a statutory maximum, never pay. Defaulted so a row of an earlier revision still parses.
    pay_max_cents: z.int().min(0).nullable().default(null),
    pay_max_period: z.enum(['meeting', 'day', 'month', 'year']).nullable().default(null),
    pay_max_annual_cents: z.int().min(0).nullable().default(null),
    // Statute-cited local delegation for pay or powers. Optional for backward compatibility.
    pay_set_by: LocalSetBySchema.nullable().optional(),
    powers_set_by: LocalSetBySchema.nullable().optional(),
    benefits: z
      .array(z.enum(['health', 'retirement', 'other']))
      .max(3)
      .nullable(),
    hours_per_week: z.number().positive().max(80).nullable(),
    full_time: z.boolean().nullable(),
    meeting_times: z
      .array(z.enum(['daytime', 'evenings', 'weekends']))
      .max(3)
      .nullable(),
    fits_day_job: z.enum(['yes', 'likely', 'no']).nullable(),
    filing_fee_cents: z.int().min(0).nullable(),
    signatures_required: z.int().min(0).nullable(),
    where_to_file: text(500).nullable(),
    eligibility: z.array(EligibilityItemSchema).max(30).nullable(),
    // D-1017: the governing body's official page and its contact page, each with its proof in
    // field_meta. Optional so a row of an earlier revision, or one that has neither, still parses.
    body_page_url: BodyPageUrlSchema.nullable().optional(),
    contact_url: BodyPageUrlSchema.nullable().optional(),
    // D-948: the body-level roll-call count, written by the bundle writer; absent or null when the
    // office sits in no body with records. Optional so a row of an earlier revision still parses.
    record_activity: z.int().min(0).nullable().optional(),
    // D-1111: false when the number of seats is not known; `seats` is then 1 and states nothing.
    // Absent or null reads as true. Such an office is not a placeholder: its other facts are known.
    seats_known: z.boolean().nullable().optional(),
    // D-1111: the least a law lets the body pay, shown in the law's words. It is never pay: nothing
    // sorts, filters or ranks by it. Optional so a row of an earlier revision still parses.
    pay_min_cents: z.int().min(0).nullable().optional(),
    pay_min_period: z.enum(['meeting', 'day', 'month', 'year']).nullable().optional(),
    pay_min_annual_cents: z.int().min(0).nullable().optional(),
    // From UNNAMED_SEATS_REVISION: why seats have no name. Absent and null both mean that no answer is
    // held; an empty list says nothing and is refused.
    unnamed_seats: z.array(BUnnamedSeatSchema).min(1).max(UNNAMED_SEATS_MAX).nullable().optional(),
    // DN-27: unified vote outcome and current holder status per seat; optional for backward compatibility.
    seat_outcomes: z.array(BSeatOutcomeSchema).min(1).max(SEAT_OUTCOMES_MAX).nullable().optional(),
    // From NO_DATE_REVISION: why the next election has no date, with the law or the source that proves
    // it in field_meta. Absent and null both mean that nothing proves a reason.
    no_date: BNoDateSchema.nullable().optional(),
    field_meta: FieldMetaMapSchema,
  })
  .refine(
    (o) =>
      o.pay_period !== 'day' ||
      (!o.placeholder &&
        (o.pay_kind === 'stipend' ||
          (o.pay_kind === 'salary' &&
            (o.office_type_id === 'state-house' || o.office_type_id === 'state-senate'))) &&
        o.pay_amount_cents !== null &&
        o.pay_amount_cents > 0 &&
        o.pay_annual_cents === null),
    'A daily stipend or state legislative salary has a positive amount and no annual equivalent',
  )
  .refine((o) => o.seats_up_next === null || o.body_size === null || o.seats_up_next <= o.body_size)
  .refine(
    (o) =>
      o.vacant_seats_up_next === null ||
      o.seats_up_next === null ||
      o.vacant_seats_up_next <= o.seats_up_next,
  ) // offices_vacant_seats_up_next_check
  .refine(
    (o) =>
      o.party_selection === null ||
      o.office_type_id === 'party-precinct-committee' ||
      o.office_type_id === 'party-committee',
  ) // party_selection only on party committee offices
  .refine(
    (o) =>
      !o.placeholder ||
      (o.pay_annual_cents === null &&
        o.filing_fee_cents === null &&
        o.signatures_required === null &&
        o.where_to_file === null),
  ) // a placeholder office has no pay, fee, signatures or where-to-file
  .refine(
    (o) =>
      (o.pay_max_cents === null && o.pay_max_period === null && o.pay_max_annual_cents === null) ||
      (o.pay_max_cents !== null && o.pay_max_period !== null),
  ) // D-942 O-C: no maximum, or an amount with its period
  .refine(
    (o) =>
      !o.placeholder ||
      (o.pay_max_cents === null && o.pay_max_period === null && o.pay_max_annual_cents === null),
  ) // a placeholder office has no pay maximum
  .refine(
    (o) =>
      (o.pay_min_annual_cents ?? null) === null ||
      o.pay_max_annual_cents === null ||
      (o.pay_min_annual_cents ?? 0) <= o.pay_max_annual_cents,
    'pay minimum cannot exceed pay maximum',
  )
  .refine(
    (o) => !o.placeholder || o.seat_count_known !== true,
    'a placeholder office cannot mark seat_count_known true',
  )
  .refine(
    (o) =>
      !o.placeholder || ((o.pay_set_by ?? null) === null && (o.powers_set_by ?? null) === null),
    'a placeholder office has no local pay or powers delegation',
  )
  .refine(
    (o) => (o.pay_set_by ?? null) === null || o.field_meta['pay_set_by'] !== undefined,
    'pay_set_by requires proof in field_meta',
  )
  .refine(
    (o) => (o.powers_set_by ?? null) === null || o.field_meta['powers_set_by'] !== undefined,
    'powers_set_by requires proof in field_meta',
  )
  .refine(
    (o) => BODY_PAGE_COLUMNS.every((column) => quoted(o[column], o.field_meta[column])),
    'a body page or contact page needs its page URL and link text in field_meta, and a null one no proof',
  ) // D-1017
  .refine(
    (o) => o.seats_known !== false || (!o.placeholder && o.seats === 1),
    'an office whose number of seats is not known is no placeholder and has seats 1',
  ) // D-1111
  .refine(
    (o) =>
      !hasPayMin(o) || ((o.pay_min_cents ?? null) !== null && (o.pay_min_period ?? null) !== null),
    'a pay minimum is an amount with its period',
  ) // D-1111, as the maximum
  .refine((o) => !o.placeholder || !hasPayMin(o), 'a placeholder office has no pay minimum')
  .refine(
    (o) => quoted(o.pay_min_cents, o.field_meta.pay_min_cents),
    "a pay minimum needs the law's URL and words in field_meta, and a null one no proof",
  )
  .refine(
    (o) => !o.placeholder || (o.no_date ?? null) === null,
    'a placeholder office has no no_date',
  )
  .refine(
    // The words of a result are the names of its winners, so a part of a board is proved without them.
    (o) =>
      o.no_date?.reason === 'part_unknown'
        ? sourced(o.no_date.reason, o.field_meta['no_date']) &&
          o.field_meta['no_date']?.quote === null
        : quoted(o.no_date?.reason, o.field_meta['no_date']),
    'a no_date needs its page, and a law its words, in field_meta, and a null one no proof',
  );
export type BOffice = z.infer<typeof BOfficeSchema>;

export const BOfficePowerSchema = z
  .strictObject({
    source_key: SourceKeySchema,
    office_key: SlugSchema,
    power_id: RefIdSchema,
    relevance: z.int().min(1).max(3),
    quote: text(2000).nullable(),
    source_url: SafeUrlSchema.nullable(),
    confidence: ConfidenceSchema,
    checked_at: IsoInstantSchema.nullable(),
  })
  .refine((p) => p.confidence === 'low' || (p.quote !== null && p.source_url !== null));
export type BOfficePower = z.infer<typeof BOfficePowerSchema>;

/** The periods a pay amount is stated for, as the office's pay columns name them (D-1024). */
export const OFFICE_PAY_YEAR_PERIODS = ['year', 'month', 'meeting', 'day'] as const;
/** What states the amount: a law, ordinance or salary schedule (`statute`), or a compensation register or payroll (`register`). */
export const OFFICE_PAY_YEAR_BASES = ['statute', 'register'] as const;

/** One office's pay for one year and period, as its source states it (B-office_pay_years, D-1024): a full bundle only. */
export const BOfficePayYearSchema = z
  .strictObject({
    source_key: SourceKeySchema, // '<office key>|<year>|<period>'
    office_key: SlugSchema,
    year: z.int().min(2000).max(2100),
    period: z.enum(OFFICE_PAY_YEAR_PERIODS),
    amount_cents: z.int().min(0),
    basis: z.enum(OFFICE_PAY_YEAR_BASES),
    source_url: SafeUrlSchema,
    quote: text(2000),
    checked_at: IsoInstantSchema,
  })
  .refine(
    (p) => p.source_key === `${p.office_key}|${String(p.year)}|${p.period}`,
    'source_key is <office key>|<year>|<period>',
  );
export type BOfficePayYear = z.infer<typeof BOfficePayYearSchema>;

export const DeadlineConflictSchema = z.strictObject({
  track: TrackSchema,
  field: z.enum(['opens_on', 'closes_on', 'closes_time', 'petition_opens', 'petition_due']),
  computed: z.strictObject({ value: text(10), rule_citation: text(300) }),
  scraped: z.strictObject({
    value: text(10),
    source_url: SafeUrlSchema,
    quote: text(2000),
    checked_at: IsoInstantSchema,
  }),
});
export type DeadlineConflict = z.infer<typeof DeadlineConflictSchema>;

export const BElectionSchema = z.strictObject({
  source_key: SourceKeySchema,
  office_key: SlugSchema,
  election_date: IsoDateSchema,
  kind: ElectionKindSchema,
  party: PartySchema.nullable(),
  turnout_class: TurnoutClassSchema,
  deadline_conflict: z.array(DeadlineConflictSchema).min(1).max(20).nullable(),
  // D-1016 A3: the rules' electsOutright for the contest. Defaulted so a row of an earlier revision still parses.
  elects_outright: z.boolean().nullable().default(null),
  field_meta: FieldMetaMapSchema, // proof for election_date only
});
export type BElection = z.infer<typeof BElectionSchema>;

/** What the first day of a result's winners rests on (D-1134): only `cited_term_start` gives a date. */
export const TakesOfficeBasisSchema = z.enum(['cited_term_start', 'window_start', 'unknown_start']);
export type TakesOfficeBasis = z.infer<typeof TakesOfficeBasisSchema>;

/** Statutory proof that a contest was decided without a ballot vote (`results.no_vote`). */
export const BResultNoVoteSchema = z.strictObject({
  seats: z.int().min(1).max(200),
  law: text(300),
  law_url: SafeUrlSchema.nullable(),
});
export type BResultNoVote = z.infer<typeof BResultNoVoteSchema>;

export const BResultSchema = z
  .strictObject({
    source_key: SourceKeySchema,
    office_key: SlugSchema,
    election_key: SourceKeySchema.nullable(),
    election_date: IsoDateSchema,
    kind: ElectionKindSchema,
    party: PartySchema.nullable(),
    turnout_class: TurnoutClassSchema,
    total_votes: z.int().min(0).nullable(),
    winner_votes: z.int().min(0).nullable(),
    margin_votes: z.int().min(0).nullable(),
    contested: z.boolean().nullable(),
    // O-E: a retention row's yes and no votes and whether the judge was retained. Defaulted so a
    // row of an earlier revision, which has none of the three, still parses.
    yes_votes: z.int().min(0).nullable().default(null),
    no_votes: z.int().min(0).nullable().default(null),
    retained: z.boolean().nullable().default(null),
    candidates: z
      .array(
        z
          .strictObject({
            name: text(200),
            party: PartySchema.nullable(),
            votes: z.int().min(0),
            winner: z.boolean(),
            // The person the pipeline proved the winner is. A key of nobody in the data links nothing.
            person_key: SourceKeySchema.optional(),
          })
          .refine((c) => c.winner || c.person_key === undefined, 'person_key only beside a winner'),
      )
      .max(200)
      .nullable(),
    certified: z.boolean(),
    source_url: SafeUrlSchema.nullable(),
    checked_at: IsoInstantSchema.nullable(),
    // D-1134: the first day in office of the row's winners and what it rests on. A null basis says
    // nothing. Defaulted so a row of an earlier revision still parses.
    takes_office_on: IsoDateSchema.nullable().default(null),
    takes_office_basis: TakesOfficeBasisSchema.nullable().default(null),
    // Statutory proof when a contest was cancelled or seated without a ballot vote. Optional so
    // earlier revisions and ordinary ballot-voted rows remain backwards-compatible.
    no_vote: BResultNoVoteSchema.nullable().optional(),
  })
  .refine(
    (r) =>
      r.kind === 'retention' ||
      (r.yes_votes === null && r.no_votes === null && r.retained === null),
    'yes_votes, no_votes and retained only on a retention row',
  ) // results_retention_check
  .refine(
    (r) => (r.takes_office_on !== null) === (r.takes_office_basis === 'cited_term_start'),
    'takes_office_on exactly when takes_office_basis is cited_term_start',
  ) // results_takes_office_on_check
  .refine(
    (r) => r.takes_office_on === null || r.takes_office_on >= r.election_date,
    'takes_office_on is not before election_date',
  )
  .refine(
    (r) =>
      r.no_vote === undefined ||
      r.no_vote === null ||
      (r.kind !== 'retention' &&
        r.contested === false &&
        (r.total_votes === null || r.total_votes === 0) &&
        r.source_url !== null &&
        r.candidates !== null &&
        r.candidates.length >= 1 &&
        r.candidates.length <= r.no_vote.seats &&
        r.candidates.every((c) => c.winner && c.votes === 0)),
    'no_vote requires an uncontested non-retention row with zero votes, a source_url, and 1..seats winning candidates',
  );
export type BResult = z.infer<typeof BResultSchema>;

/** The elector contest columns whose proof `field_meta` holds (D-943). */
const ELECTOR_CONTEST_META_KEYS: ReadonlySet<string> = new Set([
  'electoral_votes',
  'allocation',
  'candidates',
]);

export type TrackOpeningBasis = z.infer<typeof OpeningBasisSchema>;

/** One way onto a state's presidential ballot, from a rules module's presidentialTracks: a filing track without its keys. */
export const BallotTrackSchema = z
  .strictObject({
    track: TrackSchema,
    opens_on: IsoDateSchema.nullable(),
    opening_basis: OpeningBasisSchema.optional(),
    closes_on: IsoDateSchema.nullable(),
    closes_time: LocalTimeSchema.nullable(), // null unless a source states the hour
    petition_opens: IsoDateSchema.nullable(),
    petition_due: IsoDateSchema.nullable(),
    fee_cents: z.int().min(0).nullable(),
    signatures: z.int().min(0).nullable(),
    where_to_file: text(500).nullable(),
    basis: z.enum(['computed', 'scraped', 'both']),
    source_url: SafeUrlSchema.nullable(),
    quote: text(2000).nullable(),
    rule_citation: text(300).nullable(),
    confidence: ConfidenceSchema,
    checked_at: IsoInstantSchema,
  })
  .refine((t) => t.confidence === 'low' || (t.source_url !== null && t.quote !== null))
  .refine(
    (t) =>
      t.source_url !== null ||
      [
        t.opens_on,
        t.closes_on,
        t.closes_time,
        t.petition_opens,
        t.petition_due,
        t.fee_cents,
        t.signatures,
        t.where_to_file,
      ].every((v) => v === null),
  ) // a track that holds a value has its https source (D-598)
  .refine((t) => t.opens_on === null || t.closes_on === null || t.opens_on <= t.closes_on)
  .refine((t) => t.opening_basis !== 'not_set_by_law' || t.opens_on === null)
  .refine((t) => t.closes_time === null || t.closes_on !== null);
export type BallotTrack = z.infer<typeof BallotTrackSchema>;

/**
 * One state's (or one congressional district's) contest for the electors of a presidential
 * election, for the President or the Vice President (B-elector_contests, D-943). The popular
 * figures are the state's; a Vice President's row carries electoral votes only.
 */
export const BElectorContestSchema = z
  .strictObject({
    source_key: SourceKeySchema, // '<office slug>|<YYYY-MM-DD>|<ST>' or '...|<ST>-cd<n>'
    office_key: SlugSchema,
    election_key: SourceKeySchema.nullable(),
    election_date: IsoDateSchema,
    state: StateCodeSchema,
    unit: z.string().regex(/^(state|cd:[0-9]{1,2})$/), // elector_contests_unit_check
    allocation: z.enum(['statewide', 'district']),
    electoral_votes: z.int().min(1).max(60),
    total_votes: z.int().min(0).nullable(),
    winner_votes: z.int().min(0).nullable(),
    margin_votes: z.int().min(0).nullable(),
    candidates: z
      .array(
        z.strictObject({
          name: text(200),
          party: PartySchema.nullable(),
          votes: z.int().min(0).nullable(), // null: no popular figure for this candidate
          electoral_votes: z.int().min(0).max(60).nullable(), // null: the electors' votes not known yet
          winner: z.boolean(),
        }),
      )
      .max(200)
      .nullable(),
    certified: z.boolean(),
    ballot_tracks: z.array(BallotTrackSchema).max(20).nullable(), // null: not known yet
    source_url: SafeUrlSchema.nullable(),
    checked_at: IsoInstantSchema.nullable(),
    field_meta: FieldMetaMapSchema.refine(
      (m) => Object.keys(m).every((key) => ELECTOR_CONTEST_META_KEYS.has(key)),
      'elector contest field_meta holds electoral_votes, allocation and candidates only',
    ),
  })
  .refine(
    (c) => c.unit === 'state' || c.allocation === 'district',
    'a district unit belongs to a state that allocates by district',
  );
export type BElectorContest = z.infer<typeof BElectorContestSchema>;

export const BFilingTrackSchema = z
  .strictObject({
    source_key: SourceKeySchema,
    election_key: SourceKeySchema,
    track: TrackSchema,
    opens_on: IsoDateSchema.nullable(),
    opening_basis: OpeningBasisSchema.optional(),
    closes_on: IsoDateSchema.nullable(),
    closes_time: LocalTimeSchema.nullable(), // null unless a source states the hour
    petition_opens: IsoDateSchema.nullable(),
    petition_due: IsoDateSchema.nullable(),
    fee_cents: z.int().min(0).nullable(),
    signatures: z.int().min(0).nullable(),
    where_to_file: text(500).nullable(),
    basis: z.enum(['computed', 'scraped', 'both']),
    source_url: SafeUrlSchema.nullable(),
    quote: text(2000).nullable(),
    rule_citation: text(300).nullable(),
    confidence: ConfidenceSchema,
    checked_at: IsoInstantSchema,
    field_meta: FieldMetaMapSchema,
  })
  .refine((t) => t.confidence === 'low' || (t.source_url !== null && t.quote !== null)) // at low only quote may be null on a track that holds a value (D-598)
  .refine(
    (t) =>
      t.source_url !== null ||
      [
        t.opens_on,
        t.closes_on,
        t.closes_time,
        t.petition_opens,
        t.petition_due,
        t.fee_cents,
        t.signatures,
        t.where_to_file,
      ].every((v) => v === null),
  ) // a track that holds a value has its https source (D-598)
  .refine((t) => t.opens_on === null || t.closes_on === null || t.opens_on <= t.closes_on)
  .refine(
    (t) => t.opening_basis !== 'not_set_by_law' || t.opens_on === null,
    'a track whose opening is not set by law has no opens_on date',
  )
  .refine(
    (t) =>
      t.opening_basis !== 'not_set_by_law' ||
      t.field_meta['opens_on'] !== undefined ||
      t.source_url !== null,
    'not_set_by_law requires a source or proof in field_meta.opens_on',
  )
  .refine((t) => t.closes_time === null || t.closes_on !== null);
export type BFilingTrack = z.infer<typeof BFilingTrackSchema>;

export const PhotoRecordSchema = z.strictObject({
  // every field or no photo (D-333)
  asset: RelPathSchema, // '../../assets/photos/<sha256>.jpg'
  width: z.int().min(1).max(4000),
  height: z.int().min(1).max(8000),
  source_url: SafeUrlSchema,
  author: text(300),
  license: z.enum([
    'CC0-1.0',
    'CC-BY-1.0',
    'CC-BY-2.0',
    'CC-BY-2.5',
    'CC-BY-3.0',
    'CC-BY-4.0',
    // D-1111: share-alike, shown whole on the person's own page only (isProfileOnlyLicense).
    'CC-BY-SA-1.0',
    'CC-BY-SA-2.0',
    'CC-BY-SA-2.5',
    'CC-BY-SA-3.0',
    'CC-BY-SA-4.0',
    'LicenseRef-PD',
    'LicenseRef-PD-USGov',
    'LicenseRef-Released', // a portrait a legislature released; license_url is the page of its terms
  ]),
  license_url: SafeUrlSchema,
  credit_text: text(400),
  modified: z.boolean(),
  retrieved_at: IsoInstantSchema,
});
export type PhotoRecord = z.infer<typeof PhotoRecordSchema>;

/** The people columns whose proof `field_meta` holds (D-944). */
const PERSON_META_KEYS: ReadonlySet<string> = new Set(['party']);

export const BPersonSchema = z
  .strictObject({
    source_key: SourceKeySchema,
    slug: SlugSchema,
    name: text(200),
    first_name: text(100).nullable(),
    middle_name: text(100).nullable(),
    last_name: text(100).nullable(),
    suffix: text(20).nullable(),
    party: PartySchema.nullable(),
    photo: PhotoRecordSchema.nullable(),
    website: SafeUrlSchema.nullable(),
    roster_only: z.boolean(),
    origin: z.strictObject({
      created_by: z.literal('bundle'),
      key: SourceKeySchema,
      datasets: z.array(text(60)).min(1).max(10),
    }),
    // The proof of party only (D-944); defaulted so a row of an earlier revision still parses.
    field_meta: FieldMetaMapSchema.refine(
      (m) => Object.keys(m).every((key) => PERSON_META_KEYS.has(key)),
      'person field_meta holds party only',
    ).default({}),
  })
  .refine((p) => p.party !== null || p.field_meta.party === undefined, 'no proof of a null party');
/** A person row as a writer builds it: `field_meta` may be left out (the schema defaults it), so an earlier stage's rows still type-check. */
export type BPerson = z.input<typeof BPersonSchema>;

/** One party key's display name and where it was read (B-parties, D-944): a full bundle only. */
export const BPartySchema = z
  .strictObject({
    source_key: PartySchema, // equals key
    key: PartySchema,
    name: text(120),
    source_url: SafeUrlSchema,
    checked_at: IsoInstantSchema,
  })
  .refine((p) => p.source_key === p.key, 'source_key equals key');
export type BParty = z.infer<typeof BPartySchema>;

export const BPersonAliasSchema = z.strictObject({
  source_key: SourceKeySchema,
  person_key: SourceKeySchema,
  alias: text(200),
});
export type BPersonAlias = z.infer<typeof BPersonAliasSchema>;

/** The officeholder proofs `field_meta` holds: who holds the seat, `since`, `term_end`, `term_ended_on`, `not_running` and `term_limited`. */
const OFFICEHOLDER_META_KEYS: ReadonlySet<string> = new Set([
  'person',
  'since',
  'term_end',
  'term_ended_on',
  'not_running',
  'term_limited',
]);

const BOfficeholderObject = z.strictObject({
  source_key: SourceKeySchema,
  office_key: SlugSchema,
  person_key: SourceKeySchema,
  seat_label: text(100).nullable(),
  since: IsoDateSchema.nullable(),
  until: IsoDateSchema.nullable(),
  // O-D: the day the current term ends; defaulted so a row of an earlier revision still parses.
  term_end: IsoDateSchema.nullable().default(null),
  // D-1111: the day the term ended by law, set only while no successor is on file; never worked out
  // from term_end alone. Optional so a row of an earlier revision still parses.
  term_ended_on: IsoDateSchema.nullable().optional(),
  seat_up_next: z.boolean().nullable(),
  term_limited: z.boolean().nullable(),
  not_running: z.boolean().nullable(),
  cash_on_hand_cents: z.int().min(0).nullable(),
  cash_as_of: IsoDateSchema.nullable(),
  cash_source_url: SafeUrlSchema.nullable(),
  // From PEOPLE_OVER_TIME_REVISION: the roles inside the body. Absent and null both mean that none is
  // on file, never that the holder has none.
  roles: z.array(BHolderRoleSchema).min(1).max(HOLDER_ROLES_MAX).nullable().optional(),
  // The proof of the holder, since, term_end, term_ended_on, not_running and term_limited only (D-944, D-945, D-942 O-A, D-1111); defaulted like term_end.
  field_meta: HolderMetaMapSchema.refine(
    (m) => Object.keys(m).every((key) => OFFICEHOLDER_META_KEYS.has(key)),
    'officeholder field_meta holds person, since, term_end, term_ended_on, not_running and term_limited only',
  ).default({}),
});
export const BOfficeholderSchema = BOfficeholderObject.refine(
  (h) => sourced(h.term_ended_on, h.field_meta.term_ended_on),
  'a term_ended_on needs its proof with a source URL in field_meta, and a null one no proof',
).refine(
  (h) => (h.term_ended_on ?? null) === null || h.until === null,
  'a term_ended_on is for a holder with no until: one who left has no open question',
); // D-1111
export type BOfficeholder = z.infer<typeof BOfficeholderSchema>;

export const BGivenNameAliasSchema = z.strictObject({
  source_key: SourceKeySchema,
  canonical: z.string().regex(/^[a-z][a-z' -]{0,40}$/),
  alias: z.string().regex(/^[a-z][a-z' -]{0,40}$/),
  source: z.enum(['nicknames', 'supplement']), // 'admin' rows are written only by the admin tool
});
export type BGivenNameAlias = z.infer<typeof BGivenNameAliasSchema>;

export const BPowerPhrasesSchema = z.strictObject({
  source_key: RefIdSchema, // the power id
  power_id: RefIdSchema,
  phrases: z.array(text(200)).min(20).max(40), // D-292: 20 to 40 reviewed phrasings
});
export type BPowerPhrases = z.infer<typeof BPowerPhrasesSchema>;

export const BSearchSynonymSchema = z.strictObject({
  source_key: z.string().regex(/^[a-z][a-z0-9 '-]{0,59}$/),
  term: z.string().regex(/^[a-z][a-z0-9 '-]{0,59}$/),
  expands_to: z
    .array(z.string().regex(/^[a-z][a-z0-9 '-]{0,59}$/))
    .min(1)
    .max(20),
});
export type BSearchSynonym = z.infer<typeof BSearchSynonymSchema>;

/** The stored field map of a fillable form (forms.field_map, D-334): which AcroForm field gets which runner value. */
export const FieldMapSchema = z.strictObject({
  fields: z
    .array(
      z.strictObject({
        pdf_name: text(200),
        type: z.enum(['text', 'checkbox', 'radio', 'choice']),
        source: z.enum(['name', 'address', 'office', 'district', 'election_date', 'party']),
        option_value: text(200).nullable(),
        max_length: z.int().min(1).max(10_000).nullable(),
        note: text(300).nullable(),
      }),
    )
    .min(1)
    .max(200),
  never_fill: z.array(text(200)).max(200),
  flatten: z.boolean(),
  rows_per_sheet: z.int().min(1).max(200).nullable(),
});
/** A form's field map as the bundle and forms.field_map store it. */
export type FieldMap = z.infer<typeof FieldMapSchema>;

/** One official candidate form of the forms file (B-forms): a fillable form carries its field map. */
export const BFormSchema = z
  .strictObject({
    source_key: SourceKeySchema,
    state: StateCodeSchema,
    office_type_id: RefIdSchema.nullable(),
    jurisdiction_key: SourceKeySchema.nullable(),
    kind: z.enum(['declaration', 'petition', 'finance_registration', 'other']),
    ballot_line: BallotLineSchema.nullable(),
    title: text(300),
    source_url: SafeUrlSchema,
    asset: RelPathSchema, // '../../assets/forms/<sha256>.pdf'
    sha256: Hex64Schema,
    field_map: FieldMapSchema.nullable(),
    status: z.enum(['fillable', 'link_only']),
    check_by_hand: z.boolean(),
    checked_at: IsoInstantSchema,
  })
  .refine((f) => f.status === 'link_only' || f.field_map !== null);
/** One row of the forms file. */
export type BForm = z.infer<typeof BFormSchema>;

/** One report a full bundle resolves (B-field_report_resolutions): the loader marks it `fixed` while it is open on the office named (PIPE-loader-field-reports). */
export const BFieldReportResolutionSchema = z.strictObject({
  source_key: z.uuid(), // the report id
  report_id: z.uuid(),
  office_key: SlugSchema,
  field: z
    .string()
    .regex(/^[a-z][a-z0-9_]*$/)
    .nullable(),
});
/** One row of the field_report_resolutions file. */
export type BFieldReportResolution = z.infer<typeof BFieldReportResolutionSchema>;
