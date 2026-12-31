// PIPE-template-schema: the shape of data/templates/<st>.yaml. Frozen once released; later changes
// are additive.
import {
  IsoDateSchema,
  LocalSetBySchema,
  PartySchema,
  RefIdSchema,
  SafeUrlSchema,
  TemplateElectorateSchema,
  normalizeOfficeElectorate,
  text,
} from '@citizenrun/shared';
import type { TemplateElectorate, WireElectorate } from '@citizenrun/shared';
import { z } from 'zod';

export const TEMPLATE_SCHEMA_VERSION = 1;

/** A fact taken from a statute, constitution, charter or official page, with its proof. */
export const cited = <T extends z.ZodType>(value: T) =>
  z.strictObject({
    value,
    source_url: SafeUrlSchema,
    quote: text(2000), // exact text; grounded by PIPE-templates step 3
    citation: text(300), // 'RCW 29A.24.050'
  });

export const TemplateEligibilitySchema = z.strictObject({
  kind: z.enum([
    'min_age',
    'residency',
    'registered_voter',
    'party_member',
    'outside_employment_ban',
    'resign_to_run',
    'other',
  ]),
  value: text(300), // '18', 'resident of the district for 1 year', ...
  source_url: SafeUrlSchema,
  quote: text(2000),
  citation: text(300),
  // Optional: marks that this `other` item restates one or more state `eligibility_common` `other`
  // rules in other words so `mergeEligibility` does not emit both. `true` suppresses all common
  // `other` items; an array of strings suppresses common `other` items matching by value or citation.
  replaces_common: z.union([z.literal(true), z.array(text(300)).min(1)]).optional(),
});

export const PowerRoleSchema = z.enum(['decides', 'veto']);
export type PowerRole = z.infer<typeof PowerRoleSchema>;

export const PowerEntrySchema = z.strictObject({
  power: RefIdSchema,
  relevance: z.int().min(1).max(3),
  source_url: SafeUrlSchema,
  quote: text(2000),
  citation: text(300),
  /** Distinguishes executive sign/veto authority from direct legislative decision-making. */
  role: PowerRoleSchema.optional(),
});

/**
 * A power held by an office under a local charter or an unverified municipal class, emitted
 * without a statutory quote (`quote: null`, `source_url: null`, `confidence: 'low'`) so the
 * power is preserved without citing a statute written for another class of municipality.
 */
export const UnquotedPowerEntrySchema = z.strictObject({
  power: RefIdSchema,
  relevance: z.int().min(1).max(3),
  role: PowerRoleSchema.optional(),
  note: text(300).optional(),
});

export const CityClassSchema = z.enum([
  'first_class',
  'second_class',
  'third_class',
  'fourth_class',
  'code_charter',
  'mayor_aldermanic',
  'manager_commission',
  'home_rule',
  'private_act',
  'borough',
  'mixed',
]);
export type CityClass = z.infer<typeof CityClassSchema>;

export const LocalCitedPaySchema = z.strictObject({
  local: z.literal(true),
  set_by: LocalSetBySchema,
  source_url: SafeUrlSchema,
  quote: text(2000),
  citation: text(300),
});

export const LocalPowersDelegationSchema = z.strictObject({
  local: z.literal(true),
  set_by: LocalSetBySchema,
  source_url: SafeUrlSchema,
  quote: text(2000),
  citation: text(300),
});

export const PayEntrySchema = z.union([
  z.strictObject({
    kind: z.enum(['salary', 'stipend', 'per_meeting', 'none']),
    amount_cents: z.int().min(0),
    period: z.enum(['year', 'month', 'meeting']),
    source_url: SafeUrlSchema,
    quote: text(2000),
    citation: text(300),
  }),
  z.strictObject({ rule: z.literal('county_pay') }), // computed by rules.countyPay (D-317)
  z.strictObject({ local: z.literal(true) }), // set by each body; left to the crawl
  LocalCitedPaySchema, // set locally with statute citation naming who decides
]);

export const StaggerGroupSchema = z.strictObject({
  group: z.string().regex(/^[A-Z]$/),
  seats: z.int().min(1),
  every: z.int().min(1).max(12), // elected in years y with (y - first) mod every = 0
  first: z.int().min(1990).max(2100),
  // Optional per-seat term length for mixed-term boards whose seats serve different statutory terms.
  term_years: cited(z.number().positive().max(15)).optional(),
});

export const WeekdayNameSchema = z.enum(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']);
export type WeekdayName = z.infer<typeof WeekdayNameSchema>;

/** Fixed calendar day or nth weekday of a month (original term-start shape). */
export const FixedOrNthTermStartRuleSchema = z.strictObject({
  month: z.int().min(1).max(12),
  day: z.int().min(1).max(31).nullable(), // a fixed day, or
  nth_weekday: z
    .strictObject({
      n: z.int().min(1).max(5),
      weekday: WeekdayNameSchema,
    })
    .nullable(),
  year_offset: z.int().min(0).max(1), // 1: the year after the election
});

/** First occurrence of a weekday on or after `month`/`from_day`. */
export const OnOrAfterTermStartRuleSchema = z.strictObject({
  kind: z.literal('on_or_after'),
  month: z.int().min(1).max(12),
  from_day: z.int().min(1).max(31),
  weekday: WeekdayNameSchema,
  year_offset: z.int().min(0).max(1),
});

/** Fixed calendar day rolled forward off Sunday, weekend, or legal holiday. */
export const RollSkipSchema = z.enum([
  'sunday',
  'weekend',
  'sunday_or_holiday',
  'weekend_or_holiday',
]);
export const RollTermStartRuleSchema = z.strictObject({
  kind: z.literal('roll'),
  month: z.int().min(1).max(12),
  day: z.int().min(1).max(31),
  skip: RollSkipSchema,
  year_offset: z.int().min(0).max(1),
});

/** Offset measured from election day: fixed day count or nth weekday after election day. */
export const DaysAfterElectionTermStartRuleSchema = z.strictObject({
  kind: z.literal('days_after_election'),
  days: z.int().min(0).max(365).nullable(),
  nth_weekday: z
    .strictObject({
      n: z.int().min(1).max(12),
      weekday: WeekdayNameSchema,
    })
    .nullable(),
});

/** One endpoint of a statutory term-start window. */
export const TermStartWindowBoundSchema = z.union([
  z.strictObject({
    kind: z.literal('fixed'),
    month: z.int().min(1).max(12),
    day: z.int().min(1).max(31),
    year_offset: z.int().min(0).max(1),
  }),
  z.strictObject({
    kind: z.literal('days_after_election'),
    days: z.int().min(0).max(365),
  }),
]);

/** Statutory start window bounded by earliest (`not_before`) and latest (`not_after`) lawful day. */
export const WindowTermStartRuleSchema = z.strictObject({
  kind: z.literal('window'),
  not_before: TermStartWindowBoundSchema,
  not_after: TermStartWindowBoundSchema,
});

const BaseSingleTermStartRuleSchema = z.union([
  FixedOrNthTermStartRuleSchema,
  OnOrAfterTermStartRuleSchema,
  RollTermStartRuleSchema,
  DaysAfterElectionTermStartRuleSchema,
  WindowTermStartRuleSchema,
]);

/** Explicit statutory or resolution start dates keyed by election year, with an optional fallback rule. */
export const DatesTermStartRuleSchema = z.strictObject({
  kind: z.literal('dates'),
  dates: z.record(z.string().regex(/^\d{4}$/), IsoDateSchema),
  fallback: BaseSingleTermStartRuleSchema.nullable().default(null),
});

export const SingleTermStartRuleSchema = z.union([
  FixedOrNthTermStartRuleSchema,
  OnOrAfterTermStartRuleSchema,
  RollTermStartRuleSchema,
  DaysAfterElectionTermStartRuleSchema,
  WindowTermStartRuleSchema,
  DatesTermStartRuleSchema,
]);

/** Per-seat statutory term starts for multi-seat bodies or courts whose seats begin on distinct dates. */
export const PerSeatTermStartRuleSchema = z.strictObject({
  kind: z.literal('per_seat'),
  seats: z
    .array(
      z.strictObject({
        seat_label: text(100),
        start: SingleTermStartRuleSchema,
      }),
    )
    .min(1)
    .max(100),
});

/** The day or statutory window a term begins, as constitution or statute states it. */
export const TermStartRuleSchema = z.union([
  FixedOrNthTermStartRuleSchema,
  OnOrAfterTermStartRuleSchema,
  RollTermStartRuleSchema,
  DaysAfterElectionTermStartRuleSchema,
  WindowTermStartRuleSchema,
  DatesTermStartRuleSchema,
  PerSeatTermStartRuleSchema,
]);

/** Cited statutory or constitutional term-start rule. */
export const TermStartSchema = cited(TermStartRuleSchema).nullable().default(null);

/** O-E: the yes share that retains a judge. */
export const RetentionSchema = z
  .strictObject({
    threshold_pct: cited(z.number().min(50).max(100)),
    comparison: z.enum(['more_than', 'at_least']),
  })
  .nullable()
  .default(null);

const NextPaySchema = PayEntrySchema.options[0]
  .extend({
    kind: z.literal('salary'),
    period: z.literal('year'),
  })
  .optional();

/**
 * Cited partisan flag; `default: true` marks a statutory default that a local ordinance may
 * override, `mode: 'choice'` marks candidate-optional party designation on the ballot, and
 * `effective_from` / `prior_value` record dated statutory transitions. `quote` may be null with a
 * concise `note` when a source summary is not verbatim statutory text.
 */
export const PartisanSchema = z
  .strictObject({
    value: z.boolean(),
    source_url: SafeUrlSchema,
    quote: text(2000).nullable(), // exact text when verbatim from the source; null when explained in `note`
    citation: text(300), // 'RCW 29A.24.050'
    note: text(2000).optional(),
    default: z.literal(true).optional(),
    mode: z.enum(['partisan', 'nonpartisan', 'choice']).optional(),
    effective_from: IsoDateSchema.optional(),
    prior_value: z.boolean().optional(),
  })
  .refine((entry) => entry.quote !== null || entry.note !== undefined, {
    path: ['note'],
    message: 'note is required when quote is null',
  })
  .nullable();

function isCalendarIsoDate(value: string): boolean {
  const [y, m, d] = value.split('-').map(Number);
  if (y === undefined || m === undefined || d === undefined) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() + 1 === m && dt.getUTCDate() === d;
}

/** One unit excluded from a template office starting on a verified statutory effective date. */
export const DatedUnitExclusionSchema = z.strictObject({
  unit_key: z.string().min(1).max(60),
  from: IsoDateSchema.refine(isCalendarIsoDate, { message: 'must be a valid calendar date' }),
});

export const OfficeEntrySchema = z.strictObject({
  key: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/), // unique in the state; part of the office identity (PIPE-slugs)
  office_type: RefIdSchema,
  applies_to: z
    .strictObject({
      // optional narrowing inside a government type
      name_pattern: z.string().max(400).nullable(), // a regular expression on the jurisdiction name
      population_min: z.int().min(0).nullable(),
      population_max: z.int().min(0).nullable(),
      // optional explicit place-key/GEOID allowlist and denylist (e.g., census:123456 or FIPS GEOID);
      // an empty allowlist (`unit_keys: []`) hides a locally optional office by default until verified units are listed.
      unit_keys: z.array(z.string().min(1).max(60)).optional(),
      exclude_unit_keys: z.array(z.string().min(1).max(60)).min(1).optional(),
      // optional dated denylist: exclude each unit starting on `from` (YYYY-MM-DD), keeping
      // sitting officers on screen until their running term expires.
      exclude_unit_keys_from: z.array(DatedUnitExclusionSchema).min(1).optional(),
    })
    .superRefine((narrow, ctx) => {
      if (narrow.exclude_unit_keys_from === undefined) return;
      const immediate = new Set(narrow.exclude_unit_keys ?? []);
      const seen = new Set<string>();
      narrow.exclude_unit_keys_from.forEach((item, index) => {
        if (immediate.has(item.unit_key)) {
          ctx.addIssue({
            code: 'custom',
            path: ['exclude_unit_keys_from', index, 'unit_key'],
            message: 'unit_key cannot appear in both exclude_unit_keys and exclude_unit_keys_from',
          });
        }
        if (seen.has(item.unit_key)) {
          ctx.addIssue({
            code: 'custom',
            path: ['exclude_unit_keys_from', index, 'unit_key'],
            message: 'duplicate unit_key in exclude_unit_keys_from',
          });
        }
        seen.add(item.unit_key);
      });
    })
    .nullable(),
  title: text(200), // pattern: {jurisdiction}, {label}
  seats: z
    .strictObject({
      arrangement: z.enum(['at_large', 'by_district', 'mixed']),
      count: cited(z.int().min(1)).nullable(), // at-large seats
      district_count: cited(z.int().min(1)).nullable(), // by-district seats
      label_pattern: text(60).nullable(), // 'District {n}', or 'District {letter}' for lettered districts (label tokens)
      // D-965: members each district elects, only with arrangement 'by_district'; absent: 1
      per_district: z.int().min(1).max(60).optional(),
      // Explicit district/ward labels for non-contiguous or uniquely named districts.
      district_labels: z
        .array(
          z.union([
            text(80),
            z.strictObject({
              label: text(80),
              seats: z.int().min(1).max(60),
            }),
          ]),
        )
        .min(1)
        .max(60)
        .optional(),
    })
    .refine((seats) => seats.per_district === undefined || seats.arrangement === 'by_district', {
      path: ['per_district'],
      message: 'per_district belongs to a by_district office',
    })
    .refine(
      (seats) =>
        seats.district_labels === undefined ||
        seats.arrangement === 'by_district' ||
        seats.arrangement === 'mixed',
      {
        path: ['district_labels'],
        message: 'district_labels belongs to a by_district or mixed office',
      },
    ),
  body_size: cited(z.int().min(1)).nullable(),
  stagger: z.array(StaggerGroupSchema).max(6), // empty: every seat is elected together; a by_district office carries no group (PIPE-expand step 10)
  term_years: cited(z.number().positive().max(15)).nullable(),
  term_limit_terms: cited(z.int().min(1)).nullable(),
  term_start: TermStartSchema, // O-D: when a term begins
  retention: RetentionSchema, // O-E: only on a judge's entry (rule 11)
  schedule: z.string().regex(/^[a-z0-9_]+$/), // a schedule id the state's rules module exports
  track_set: z.string().regex(/^[a-z0-9_]+$/), // a track-set id the state's rules module exports
  partisan: PartisanSchema,
  powers: z.array(PowerEntrySchema).max(20), // empty: the national defaults apply (D-319)
  unquoted_powers: z.array(UnquotedPowerEntrySchema).max(20).optional(),
  city_class: CityClassSchema.optional(),
  powers_local: LocalPowersDelegationSchema.optional(),
  pay: PayEntrySchema.nullable(), // null: not known yet
  next_pay: NextPaySchema,
  pay_range: z
    .strictObject({
      min_cents: z.int().min(0),
      max_cents: z.int().min(0),
      source_url: SafeUrlSchema,
      quote: text(2000),
      citation: text(300),
    })
    .nullable(),
  benefits: cited(z.array(z.enum(['health', 'retirement', 'other']))).nullable(),
  eligibility: z.array(TemplateEligibilitySchema).max(20),
  job_restrictions: z.array(TemplateEligibilitySchema).max(10), // kinds outside_employment_ban, resign_to_run
  district: z.strictObject({ county_union: z.string().regex(/^[a-z0-9-]+$/) }).nullable(), // a county union (PIPE-geometry)
  wikidata_position: z
    .string()
    .regex(/^Q\d+$/)
    .nullable(), // statewide offices (D-315)
  roster_url: SafeUrlSchema.nullable(), // statewide offices: the agency's roster page (D-315)
  // PIPE-template-schema: the entry of a body each unit sets beside the type's other
  // entries (PIPE-expand step 2); absent: an ordinary entry
  placeholder: z.literal(true).optional(),
  // False when office existence is established by statute (carrying statutory powers, pay,
  // eligibility, and filing tracks) while multi-seat board size varies locally.
  seat_count_known: z.literal(false).optional(),
  // Statutory list of lawful board sizes (e.g., [4, 6] or [3, 5]); a certified ballot contest
  // or full-cycle contest sum picks the exact board size from this list.
  legal_sizes: cited(z.array(z.int().min(1).max(50)).min(2).max(10)).optional(),
  // D-993 item 1: the law elects part of the body at each regular election its schedule gives and
  // states no split, so each of those elections is the body's, with its seats up null ("not known
  // yet"); cited to the text that elects it in parts. Absent: D-923's term check applies.
  elected_in_part: cited(z.literal(true)).optional(),
  // Statutory date on which all sitting terms of this office expire (e.g., abolition or board
  // reorganization taking effect on a fixed future calendar date).
  terms_expire_on: cited(IsoDateSchema).optional(),
  // Statutory or voter-approved date on which a new or changed office rule takes effect.
  effective_from: cited(IsoDateSchema).optional(),
  // Statutory elected seat count taking effect after a scheduled future transition or expansion.
  successor_seats: cited(z.int().min(1)).optional(),
  // PIPE-precincts (D-318): the entry's seats are elected precinct by precinct, making one office
  // per voting district / state precinct. Allowed on a party committee's `party-precinct-committee`
  // entry whose unit is `precinct`, and on a government-type precinct election board (`county-clerk`)
  // entry. `true`: in every jurisdiction the entry applies to; `name_pattern`: only in those whose
  // name matches (a regular expression). Absent: keeps one office per jurisdiction.
  per_precinct: z
    .union([z.literal(true), z.strictObject({ name_pattern: z.string().max(200) })])
    .optional(),
  // Geographic expansion scope for an entry under `party_committee.offices`:
  // - `'county'` (default when omitted): expands once per county party jurisdiction (`party:<ST>:<countyGeoid>:<party>`).
  // - `'state'`: expands once per state party jurisdiction (`party:<ST>:state:<party>`) on `tiger:state:<FIPS>`.
  // - `'sldu'`: expands once per state senate district (`tiger:sldu:*`) on the state party jurisdiction.
  party_scope: z.enum(['county', 'state', 'sldu']).optional(),
  // Optional statutory electorate override when a specific board's voters are narrower than its
  // office_type default (for example landowners, water users, members, or farmers). Absent:
  // inherits the office type's electorate, defaulting to general_voters.
  electorate: cited(TemplateElectorateSchema).optional(),
  // How the entry's seats are filled where the party block's `selection` is not true of them: its
  // own cited way or its own proof, or null where no source says how they are filled. Only on an
  // entry of a party committee with offices; `primary_ballot` only where the block's is. Absent:
  // the block's.
  selection: cited(z.enum(['primary_ballot', 'caucus', 'party_meeting']))
    .nullable()
    .optional(),
});

export const GovernmentTypeSchema = z.strictObject({
  key: z.string().regex(/^[a-z0-9-]+$/),
  kind: z.enum(['county', 'city', 'township', 'school_district']),
  unit_type_codes: z.array(z.int().min(1).max(5)).nullable(), // narrows by the listing's UNIT_TYPE code
  school_levels: z.array(text(100)).nullable(), // narrows by SCHOOL_LEVEL_DESCRIPTION
  name_pattern: z.string().max(300).optional(), // narrows by unit name (case-insensitive regex)
  elected: cited(z.boolean()), // false: no offices and no placeholder
  offices: z.array(OfficeEntrySchema).max(250), // PIPE-template-schema: 250 (120 before)
});

export const SpecialDistrictBlockSchema = z.strictObject({
  // D-321
  key: z.string().regex(/^[a-z0-9-]+$/),
  enabling_statute: cited(text(300)),
  elected: cited(z.boolean()),
  classifier: z.strictObject({
    function_names: z.array(text(120)).min(1), // listing FUNCTION_NAME values, e.g. '92 - Electric power utility'
    name_patterns: z.array(z.string().max(200)), // case-insensitive regular expressions; empty: function name alone
    unit_keys: z.array(z.string().min(1).max(60)).min(1).max(2000).optional(), // exact unit keys; when set, only these units match
    extra_unit_keys: z.array(z.string().min(1).max(60)).min(1).max(2000).optional(), // additional verified unit keys matched alongside function_names/name_patterns
  }),
  offices: z.array(OfficeEntrySchema).max(20), // D-962
  // D-993 item 4: the board's seats are the template's own `statewide` entries with these keys
  // (an office elected statewide, as Hawaii's Office of Hawaiian Affairs trustees): a unit of the
  // block gets no office and no placeholder beside them. Absent: the block's own offices.
  statewide_seats: z
    .array(z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/))
    .min(1)
    .max(20)
    .optional(),
});

export const PartyCommitteeSchema = z.strictObject({
  // D-318
  selection: cited(z.enum(['primary_ballot', 'caucus', 'party_meeting', 'none'])),
  unit: z.enum(['precinct', 'ward', 'county', 'district']),
  seats_rule: cited(text(300)), // 'one per precinct per party', 'one or more per precinct'
  term_years: cited(z.number().positive()).nullable(),
  parties: z.array(PartySchema).min(1),
  offices: z.array(OfficeEntrySchema).min(1).max(4), // party-precinct-committee and, where provided, party-committee offices
});

// A salary for a day of legislative service is neither a meeting payment
// nor a reimbursement. Keep this variant out of ordinary office templates.
const ChamberDaySalary = PayEntrySchema.options[0].extend({
  kind: z.literal('salary'),
  period: z.literal('day'),
  amount_cents: z.int().positive(),
});

export const ChamberEntrySchema = z.strictObject({
  // state legislative chambers (PIPE-known-bodies)
  office_type: z.enum(['state-senate', 'state-house']),
  title: text(200), // pattern with {label} and, for positions, {position}
  seats_per_district: z
    .strictObject({
      // null: one seat per district
      count: cited(z.int().min(2).max(10)),
      arrangement: z.enum(['together', 'positions']), // elected together (one office) or as numbered positions (one office each)
      position_label_pattern: text(60).nullable(), // 'Position {n}' when arrangement is 'positions'; 'Position {letter}' where the statute letters them
    })
    .nullable(),
  // PIPE-template-schema: districts that elect another number of members than
  // seats_per_district gives; absent: every district follows seats_per_district
  seats_by_district: z
    .array(
      z.strictObject({
        districts: z.array(text(20)).min(1), // district labels, written as district_groups lists write them ('26A')
        count: cited(z.int().min(1).max(10)), // 1: one office with one seat; 2 or more: seats_per_district's arrangement ('together' when it is null)
      }),
    )
    .max(20)
    .optional(),
  // PIPE-template-schema: districts that overlay two or more SLDL districts and elect
  // their own members; absent: the chamber has no floterial district
  floterial_districts: z
    .array(
      z.strictObject({
        label: text(20), // the floterial district as the statute names it
        components: z.array(text(20)).min(2), // its component districts' labels
        count: cited(z.int().min(1).max(10)), // members it elects
      }),
    )
    .max(80)
    .optional(),
  district_groups: z
    .array(
      z.strictObject({
        // staggered chambers: which districts are elected when
        group: z.string().regex(/^[A-Z]$/),
        districts: z.union([z.enum(['odd', 'even', 'all']), z.array(text(20)).min(1)]),
        every: z.int().min(1).max(12),
        first: z.int().min(1990).max(2100),
        // PIPE-template-schema: seats of each district elected at one election of
        // the group (one of two senators); absent: every seat
        seats_up: z.int().min(1).max(10).optional(),
      }),
    )
    .min(1),
  term_years: cited(z.number().positive().max(15)).nullable(),
  term_limit_terms: cited(z.int().min(1)).nullable(),
  term_start: TermStartSchema, // O-D: when a term begins
  partisan: PartisanSchema,
  pay: z.union([PayEntrySchema, ChamberDaySalary]).nullable(),
  next_pay: NextPaySchema,
  schedule: z.string().regex(/^[a-z0-9_]+$/),
  track_set: z.string().regex(/^[a-z0-9_]+$/),
  powers: z.array(PowerEntrySchema).max(20),
  eligibility: z.array(TemplateEligibilitySchema).max(20),
  job_restrictions: z.array(TemplateEligibilitySchema).max(10),
});

export const FederalEntrySchema = z.strictObject({
  // U.S. House and Senate contests in the state
  partisan: PartisanSchema,
  schedule: z.string().regex(/^[a-z0-9_]+$/),
  track_set: z.string().regex(/^[a-z0-9_]+$/),
});

export const MunicipalCharterEntrySchema = z.strictObject({
  city: text(120),
  charter_type: text(100),
  updated_through: IsoDateSchema.nullable(),
  charter_url: SafeUrlSchema,
});

export const StateTemplateSchema = z.strictObject({
  schema_version: z.literal(1),
  state: z.string().regex(/^[A-Z]{2}$/),
  name: text(60),
  rules_module: z.string().regex(/^[a-z]{2}$/), // packages/rules/src/states/<st>.ts
  county_pay: z.enum(['statute', 'local', 'mixed']), // D-317
  calendar_pages: z.array(
    z.strictObject({
      url: SafeUrlSchema,
      scope: z.enum(['state', 'county', 'city', 'township', 'school_district', 'special_district']),
      notes: text(300).nullable(),
    }),
  ),
  municipal_charters: z.array(MunicipalCharterEntrySchema).max(2000).optional(),
  parties_with_primaries: z.array(PartySchema), // empty for top-two, top-four and nonpartisan-only states
  government_types: z.array(GovernmentTypeSchema).min(1),
  statewide: z.array(OfficeEntrySchema), // D-315: the only source of statewide offices
  legislature: z.array(ChamberEntrySchema).min(1).max(2), // Nebraska: one chamber
  federal: z.strictObject({ us_house: FederalEntrySchema, us_senate: FederalEntrySchema }),
  county_sets: z.array(
    z.strictObject({
      id: z.string().regex(/^[a-z0-9-]+$/),
      name: text(120),
      // a county GEOID, or a COUSUB GEOID (PIPE-geometry)
      counties: z.array(z.string().regex(/^(\d{5}|\d{10})$/)).min(1),
      source_url: SafeUrlSchema,
      quote: text(2000),
      citation: text(300),
    }),
  ),
  special_districts: z.array(SpecialDistrictBlockSchema),
  party_committee: PartyCommitteeSchema,
  eligibility_common: z.array(TemplateEligibilitySchema), // applies to every office unless overridden (non-`other` by kind; `other` by matching quote/value or `replaces_common`)
  notes: text(2000).nullable(),
});

export type StateTemplate = z.infer<typeof StateTemplateSchema>;
export type MunicipalCharterEntry = z.infer<typeof MunicipalCharterEntrySchema>;
export type OfficeEntry = z.infer<typeof OfficeEntrySchema>;
export type GovernmentType = z.infer<typeof GovernmentTypeSchema>;
export type SpecialDistrictBlock = z.infer<typeof SpecialDistrictBlockSchema>;
export type PartyCommittee = z.infer<typeof PartyCommitteeSchema>;
export type ChamberEntry = z.infer<typeof ChamberEntrySchema>;
export type FederalEntry = z.infer<typeof FederalEntrySchema>;
export type PayEntry = z.infer<typeof PayEntrySchema>;
export type LocalCitedPay = z.infer<typeof LocalCitedPaySchema>;
export type LocalPowersDelegation = z.infer<typeof LocalPowersDelegationSchema>;
export type StaggerGroup = z.infer<typeof StaggerGroupSchema>;
export type PowerEntry = z.infer<typeof PowerEntrySchema>;
export type TemplateEligibility = z.infer<typeof TemplateEligibilitySchema>;
export type FixedOrNthTermStartRule = z.infer<typeof FixedOrNthTermStartRuleSchema>;
export type OnOrAfterTermStartRule = z.infer<typeof OnOrAfterTermStartRuleSchema>;
export type RollTermStartRule = z.infer<typeof RollTermStartRuleSchema>;
export type DaysAfterElectionTermStartRule = z.infer<typeof DaysAfterElectionTermStartRuleSchema>;
export type TermStartWindowBound = z.infer<typeof TermStartWindowBoundSchema>;
export type WindowTermStartRule = z.infer<typeof WindowTermStartRuleSchema>;
export type SingleTermStartRule = z.infer<typeof SingleTermStartRuleSchema>;
export type PerSeatTermStartRule = z.infer<typeof PerSeatTermStartRuleSchema>;
export type TermStartRule = z.infer<typeof TermStartRuleSchema>;
export type Retention = NonNullable<z.infer<typeof RetentionSchema>>;

/**
 * Resolves the effective electorate for a template office entry, falling back to its office type's
 * electorate and ultimately `general_voters` when omitted.
 */
export function effectiveOfficeElectorate(
  entry: Pick<OfficeEntry, 'electorate'>,
  officeTypeElectorate?: TemplateElectorate | WireElectorate | null,
): TemplateElectorate {
  if (entry.electorate !== undefined) {
    return entry.electorate.value;
  }
  return normalizeOfficeElectorate(officeTypeElectorate);
}
