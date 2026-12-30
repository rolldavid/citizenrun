// The stage-internal file `office_refs.ndjson.gz`: one row per office, written beside its `offices`
// file by every stage that creates offices. It carries the office identity (PIPE-slugs) and the
// inputs of the rules' OfficeRef. It is never a bundle file.
import type { OfficeRef } from '@citizenrun/rules';
import {
  IsoDateSchema,
  IsoInstantSchema,
  PartySchema,
  RefIdSchema,
  SafeUrlSchema,
  SlugSchema,
  SourceKeySchema,
} from '@citizenrun/shared';
import { z } from 'zod';
import { StaggerGroupSchema, TermStartRuleSchema } from '../../templates/schema.ts';

/**
 * The cycle an office is elected on when no rule cites its years (D-923, D-942 O-A, D-1016 A2):
 * elected in the years `first + k × every`, `citation` its source in the rules' Citation shape.
 * `basis` says where it comes from: a certified anchoring result (`result`, the default when
 * absent), whose source key is `result_key`, or a cited county or body election page of
 * `data/local-cycles/<st>.yaml` (`page`), whose `result_key` is null. `checked_at` is the result's
 * `checked_at`, or the time the page's quote was grounded. `date_schedule` is set only for an office
 * with no schedule whose anchoring results fall on a date the rules give other than November's
 * election day: the schedule whose dates its elections take; absent or null, November's.
 */
export const DerivedCycleRowSchema = z
  .strictObject({
    first: z.int().min(1789).max(2200),
    every: z.int().min(1).max(15),
    citation: z.strictObject({
      citation: z.string().min(1).max(300),
      sourceUrl: SafeUrlSchema,
      quote: z.string().min(1).max(2000),
      validFrom: IsoDateSchema,
      validTo: IsoDateSchema.nullable(),
    }),
    result_key: SourceKeySchema.nullable(),
    checked_at: IsoInstantSchema.nullable(),
    basis: z.enum(['result', 'page']).optional(),
    election_date: IsoDateSchema.optional(),
    status: z.enum(['held', 'cancelled']).optional(),
    seats_up: z.int().min(1).max(1000).optional(),
    second_date: IsoDateSchema.optional(),
    second_kind: z.enum(['general', 'general_runoff', 'primary_runoff', 'primary']).optional(),
    date_schedule: z
      .string()
      .regex(/^[a-z0-9_]+$/)
      .nullable()
      .optional(),
  })
  .refine(
    (row) => (row.basis === 'page') === (row.result_key === null),
    'a result cycle names its result and a page cycle none',
  )
  .refine(
    (row) => (row.second_date === undefined) === (row.second_kind === undefined),
    'second_date and second_kind must either both be set or both be omitted',
  )
  .refine(
    (row) =>
      row.second_date === undefined ||
      (row.election_date !== undefined && row.second_date > row.election_date),
    'second_date requires an earlier election_date',
  );
export type DerivedCycleRow = z.infer<typeof DerivedCycleRowSchema>;

export const OfficeRefRowSchema = z.strictObject({
  slug: SlugSchema,
  identity: z.string().min(1).max(700), // PIPE-slugs office identity
  origin: z.enum(['s02-known', 's02-coops', 's04-expand']),
  template_key: z
    .string()
    .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/)
    .nullable(), // the template office key; null for a stage-2 office with no template entry
  office_type_id: RefIdSchema,
  jurisdiction_key: SourceKeySchema,
  jurisdiction_kind: z.enum([
    'state',
    'county',
    'city',
    'township',
    'school_district',
    'special_district',
    'coop',
    'party',
  ]),
  district_key: SourceKeySchema,
  county_geoid: z
    .string()
    .regex(/^\d{5}$/)
    .nullable(),
  party: PartySchema.nullable(), // party committee offices only
  party_selection: z.enum(['primary_ballot', 'caucus', 'party_meeting']).nullable(),
  partisan: z.boolean().nullable(),
  schedule: z
    .string()
    .regex(/^[a-z0-9_]+$/)
    .nullable(), // null: no election is generated
  track_set: z
    .string()
    .regex(/^[a-z0-9_]+$/)
    .nullable(),
  stagger: z.array(StaggerGroupSchema).max(6), // the groups this office's seats belong to; [] when every seat is elected together
  stagger_group: z
    .string()
    .regex(/^[A-Z]$/)
    .nullable(), // the group passed to the rules as OfficeRef.staggerGroup
  seats: z.int().min(1).max(1000),
  body_size: z.int().min(1).max(1000).nullable(),
  term_years: z.number().positive().max(15).nullable(),
  pay_annual_cents: z.int().min(0).nullable(),
  pay_range: z.strictObject({ min_cents: z.int().min(0), max_cents: z.int().min(0) }).nullable(),
  template_seats: z.int().min(1).nullable(), // a grounded template seat count, for the plausibility rule on seat counts
  population: z.int().min(0).nullable(),
  // Set by stage 4 from stage 7's results or a cited election page (D-942 O-A, D-1016 A2); absent
  // in a row written before it or by another stage, which reads as null.
  derived_cycle: DerivedCycleRowSchema.nullable().optional(),
  // D-993 item 1: the template entry's `elected_in_part`; absent: not elected in part.
  elected_in_part: z.literal(true).optional(),
  // PIPE-bundle-writer's precinct ramp (D-318): the form of a party office that stage 4 writes in
  // two forms, `precinct` on a voting district and `county` the stand-in it replaces; absent on
  // every other office. Never a bundle field.
  ramp: z.enum(['precinct', 'county']).optional(),
  // Cited statutory or constitutional term-start rule; absent or null when not cited.
  term_start: TermStartRuleSchema.nullable().optional(),
  // False when office existence is established by statute but multi-seat count varies locally.
  seat_count_known: z.boolean().optional(),
  // Statutory list of lawful board sizes for ballot-based size resolution.
  legal_sizes: z.array(z.int().min(1).max(50)).min(2).max(10).optional(),
  // PIPE-slugs: the old identity stage 4 took this office's slug from; absent when it took none, or
  // in a row written before it.
  slug_from: z.string().min(1).max(700).optional(),
  // Seat election arrangement bridged from verified board sizes or templates.
  seat_arrangement: z.enum(['at_large', 'by_district', 'mixed']).optional(),
  // True when a by-district or mixed board currently stands on the whole body without a GIS line.
  needs_boundary_search: z.boolean().optional(),
  // Human-readable note for by-district seats standing on the whole body without a GIS line.
  district_line_note: z.string().min(1).max(200).optional(),
});
export type OfficeRefRow = z.infer<typeof OfficeRefRowSchema>;

/** The name given to `writeRows` for this file. */
export const OFFICE_REFS_FILE = 'office_refs';

/** An office with no schedule or track set, which the rules are never asked about. */
export class OfficeRefUnscheduled extends Error {
  override readonly name = 'OfficeRefUnscheduled';

  constructor() {
    super('an office with no schedule or track set has no rules reference');
  }
}

const PLACE_KEYED_RULES_STATES: ReadonlySet<string> = new Set([
  'CO',
  'CT',
  'IL',
  'IN',
  'LA',
  'MN',
  'MO',
  'NC',
  'ND',
  'OH',
  'PA',
  'TX',
]);

/**
 * The rules' OfficeRef of an office row; `templateKey` is the template key, else the office type.
 * Throws OfficeRefUnscheduled when the row has no schedule or no track set.
 */
export function toRulesOfficeRef(row: OfficeRefRow, state: string): OfficeRef {
  if (row.schedule === null || row.track_set === null) {
    throw new OfficeRefUnscheduled();
  }
  const passPlaceKeys = PLACE_KEYED_RULES_STATES.has(state);
  const passJurisdictionKey =
    passPlaceKeys ||
    (state === 'VT' && row.schedule === 'vt_muni_village') ||
    (state === 'NY' && row.schedule === 'ny_muni_town' && row.jurisdiction_kind === 'township') ||
    (state === 'MA' && row.schedule === 'ma_muni_town_annual');
  return {
    state,
    templateKey: row.template_key ?? row.office_type_id,
    officeTypeId: row.office_type_id,
    jurisdictionKind: row.jurisdiction_kind,
    ...(passJurisdictionKey ? { jurisdictionKey: row.jurisdiction_key } : {}),
    ...(passPlaceKeys ||
    (state === 'ID' && row.schedule === 'id_county_commission') ||
    (state === 'SD' && row.office_type_id === 'county-commission') ||
    (state === 'NE' && row.office_type_id === 'county-commission') ||
    (state === 'NE' && row.schedule === 'ne_school_esu') ||
    (state === 'WI' &&
      (row.template_key === 'school-board' || row.template_key === 'wi-muni-city-alderpersons')) ||
    (state === 'NY' &&
      row.track_set === 'ny_muni_village' &&
      (row.template_key === 'village-mayor' || row.template_key === 'village-trustees')) ||
    (state === 'NY' &&
      row.origin === 's02-known' &&
      row.template_key === null &&
      row.track_set === 'ny_partisan' &&
      ['us-house', 'state-senate', 'state-house'].includes(row.office_type_id))
      ? { districtKey: row.district_key }
      : {}),
    countyGeoid: row.county_geoid,
    partisan: row.partisan,
    schedule: row.schedule,
    trackSet: row.track_set,
    staggerGroup: row.stagger_group,
    termYears: row.term_years,
    payAnnualCents: row.pay_annual_cents,
    population: row.population,
    derivedCycle:
      row.derived_cycle === null || row.derived_cycle === undefined
        ? null
        : {
            first: row.derived_cycle.first,
            every: row.derived_cycle.every,
            citation: row.derived_cycle.citation,
          },
  };
}
