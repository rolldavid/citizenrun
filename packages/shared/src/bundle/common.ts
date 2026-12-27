import { z } from 'zod';
import { SOURCE_URL_MAX, parseSafeUrl } from '../policy/links.ts'; // L-links
import { startsAfter } from '../freshness/part-day.ts';
import { PartDaySchema } from './part-day.ts';

export const BUNDLE_SCHEMA_VERSION = 1;
/** Raised for each additive change: a new file or a new field. r0 first, r1 adds results, power_phrases and search_synonyms, r2 adds forms;
 *  r3 filings, r4 field_report_resolutions, r6 the money kind (D-958), r7 term end, retention and holder proof (D-968),
 *  r8 the people's party proof and the parties file (D-944), r9 the nation jurisdiction and the elector_contests file (D-943),
 *  r10 the office pay maximum (D-942), r11 the district_registrations file (D-942), r12 the officeholder's person proof (D-968),
 *  r13 the derived mark and the officeholder's not_running and term_limited proofs (D-942 O-A),
 *  r14 the records kind and the money topic files (D-958), r15 the finance_report_deadlines and campaign_links files (D-945),
 *  r16 the records kind's person_documents file with the manifest's document publishers and texts (D-942),
 *  r17 the legislative_committees and committee_memberships files from Open States people data,
 *  r18 the records kind's executive_actions file (D-943),
 *  r19 the records kind's record_committees, committee_seats and member_attendance files (D-942 O-N, D-1014),
 *  r20 the money kind's state_lobbying_rows file (D-942, D-1015),
 *  r21 the office's body_page_url and contact_url (D-1017),
 *  r22 the election's elects_outright (D-1016 A3, D-1023),
 *  r23 the jurisdiction's government_employees_fte and government_employees_year,
 *  r24 the office_pay_years file (D-1024),
 *  r25 the records kind's executive_action_labels file (D-943),
 *  r26 the money kind's donor_categories and money_category_breakdowns files and money_scopes.category_split (D-946),
 *  r27 the records kind's roll call read_from and source_quote (D-942 O-Q),
 *  r28 the money kind's money_win_benchmarks file and the person cycle's candidate_contributions_cents and candidate_loans_cents (D-943),
 *  r29 the records kind's position_summaries file (D-943),
 *  r30 the money kind's person cycle totals check: second_source_cents, second_source_url and totals_agreement (D-944),
 *  r31 the money kind's money_spending_lines and money_spending_payees files (D-942 O-O),
 *  r32 the money kind's local scopes `<ST>-<LOCAL>` in its scope and state key fields (D-942),
 *  r33 the officeholder's term_ended_on, the jurisdiction's ended_on and successor_key,
 *  the office's seats_known, pay_min_cents, pay_min_period and pay_min_annual_cents,
 *  and the share-alike and released photo licences (D-1111),
 *  r34 the money kind's person cycle gift figures, small_donor_cents, itemisation_threshold_cents, the
 *  no_report coverage with its reason, threshold and url, money_scopes.itemisation_rule_url and the
 *  auto_link method of a finance link (D-1110, D-1117),
 *  r35 the contact_points file (D-1125),
 *  r36 the result's takes_office_on and takes_office_basis (D-1134),
 *  r37 the records kind's vote_basis of a roll call and of a member vote (D-1138),
 *  r38 the jurisdiction's county_gov_site (D-1140),
 *  r39 the campaign and place figures of a person cycle, the winners' median spending, the files
 *  money_reports and money_seat_cycles, money_scopes.source_changed_on, local scopes on the breakdown
 *  and benchmark rows, the jurisdiction's budget_basis and the winner's person_key on a result,
 *  r41 the office's unnamed_seats, and stated_on with stated_by in the proof of an officeholder's name.
 *  The loader reads a new revision before the writer sends it (D-702). */
export const STATE_LOBBYING_REVISION = 20;
export const DONOR_CATEGORIES_REVISION = 26;
export const WIN_BENCHMARKS_REVISION = 28;
export const POSITION_SUMMARIES_REVISION = 29;
export const TOTALS_CHECK_REVISION = 30;
export const SPENDING_LINES_REVISION = 31;
export const LOCAL_SCOPES_REVISION = 32;
export const APPROVED_FACTS_REVISION = 33;
export const GIFT_FIGURES_REVISION = 34;
export const CONTACT_POINTS_REVISION = 35;
export const RESULT_FIRST_DAY_REVISION = 36;
export const VOTE_BASIS_REVISION = 37;
export const COUNTY_SITE_REVISION = 38;
export const CAMPAIGN_FIGURES_REVISION = 39;
export const UNNAMED_SEATS_REVISION = 41;
export const BUNDLE_SCHEMA_REVISION = COUNTY_SITE_REVISION;
/** The highest schema_revision the load core in this build accepts; J-bundle.poll writes it to loader.json (D-458). */
export const LOADER_SCHEMA_REVISION = UNNAMED_SEATS_REVISION;

// Refuses U+0000 to U+001F and U+007F; a code-unit check, because no lint rule may be disabled (D-804).
const noControl = (s: string) => {
  for (let i = 0; i < s.length; i += 1) {
    const code = s.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) {
      return false;
    }
  }
  return true;
};
export const text = (max: number) =>
  z.string().min(1).max(max).refine(noControl, 'control character');

export const SourceKeySchema = text(600);
export const SlugSchema = z
  .string()
  .max(120)
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/); // offices_slug_check
export const RefIdSchema = z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/); // issues, powers, office types
export const SafeUrlSchema = z
  .url({ protocol: /^https$/ })
  .max(SOURCE_URL_MAX)
  .refine((u) => parseSafeUrl(u, SOURCE_URL_MAX) !== null, 'not a safe URL'); // the one safe-URL check, L-links (D-474, D-536); links are https only
export const IsoDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const LocalTimeSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/); // 24-hour HH:MM
export const IsoInstantSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
export const StateCodeSchema = z.string().regex(/^[A-Z]{2}$/);
export const PartySchema = z.string().regex(/^[a-z][a-z0-9_]{0,39}$/); // party key
export const ConfidenceSchema = z.enum(['high', 'medium', 'low']);
export const IanaZoneSchema = z
  .string()
  .max(64)
  .regex(/^[A-Za-z]+(\/[A-Za-z0-9_+-]+)+$/);
export const Hex64Schema = z.string().regex(/^[0-9a-f]{64}$/);
export const LevelSchema = z.enum(['local', 'county', 'state', 'federal', 'special']);
export const ElectionKindSchema = z.enum([
  'primary',
  'general',
  'primary_runoff',
  'general_runoff',
  'special',
  'retention',
]);
export const TrackSchema = z.enum([
  'party_primary',
  'independent',
  'nonpartisan',
  'write_in',
  'incumbent',
]);
export const TurnoutClassSchema = z.enum([
  'presidential_general',
  'midterm_general',
  'odd_year_general',
  'primary',
  'standalone_local',
  'odd_year_statewide',
  'spring_local',
  'spring_with_presidential_primary',
  'runoff',
]);
export const BallotLineSchema = z
  .string()
  .regex(/^(party:[a-z][a-z0-9_]{0,39}|independent|write_in)$/); // L-ballot-line
/** A path relative to the manifest's folder; may start with '../' only to reach another folder under bundles/ or assets/, or reports/coverage/ (the full manifest's coverage_path). */
export const RelPathSchema = z
  .string()
  .max(300)
  .regex(/^(\.\.\/){0,2}[A-Za-z0-9._/-]+$/);

/** One disagreeing source of a field value: its value as text, its source, quote and check time (D-944). */
export const FieldConflictSchema = z.strictObject({
  value: z.string().max(500),
  source_url: SafeUrlSchema.nullable(),
  quote: text(2000).nullable(),
  checked_at: IsoInstantSchema,
});

/** The rules a derived value is worked out by (D-942 O-A). */
export const DERIVED_RULES = [
  'result_cycle',
  'result_winner',
  'no_filing_after_close',
  'term_count',
] as const;
export const DerivedRuleSchema = z.enum(DERIVED_RULES);

/** The mark of a value worked out from sourced rows by a stated rule: the rule and the source keys of its inputs (D-942 O-A). */
export const DerivedMarkSchema = z.strictObject({
  rule: DerivedRuleSchema,
  inputs: z.array(SourceKeySchema).min(1).max(10),
});

/** What says the day of a list: the list itself, or the file it is in, which can only be younger. */
export const STATED_BY = ['printed', 'file'] as const;

/** The stored proof of one field value, with the optional keys rule_citation, population_source, population_year, second_source_url, conflict and derived (D-439, D-944, D-942 O-A), and for a holder's name stated_on and stated_by. */
export const FieldMetaRowSchema = z
  .strictObject({
    source_url: SafeUrlSchema.nullable(),
    quote: text(2000).nullable(),
    confidence: ConfidenceSchema,
    checked_at: IsoInstantSchema,
    rule_citation: text(300).optional(),
    population_source: z.enum(['census-gus', 'acs5', 'pl94171-block-sum']).optional(),
    population_year: z.int().min(2000).max(2100).optional(),
    second_source_url: SafeUrlSchema.optional(), // D-944: the second distinct source that agreed
    conflict: z.array(FieldConflictSchema).max(5).optional(), // D-944: grounded values of other sources that disagree
    derived: DerivedMarkSchema.optional(), // D-942 O-A: worked out from the named rows
    // The day of the list a holder's name stands on, beside the day it was read.
    stated_on: PartDaySchema.optional(),
    stated_by: z.enum(STATED_BY).optional(),
  })
  .refine(
    (m) => m.confidence === 'low' || (m.source_url !== null && m.quote !== null),
    'high and medium need source_url and quote',
  )
  .refine(
    // A derived value is never above low, except a term count (Congress has no limit).
    (m) => m.derived === undefined || m.confidence === 'low' || m.derived.rule === 'term_count',
    'a derived value is low unless it is a term count',
  )
  .refine(
    (m) => (m.stated_on === undefined) === (m.stated_by === undefined),
    'stated_on and stated_by stand together',
  )
  .refine(
    (m) => m.stated_on === undefined || !startsAfter(m.stated_on, m.checked_at),
    'a list is not from after the day it was read',
  );
const ProofMapSchema = z.record(z.string().regex(/^[a-z][a-z0-9_]*$/), FieldMetaRowSchema);
/** Whether no proof but those of `keys` has the day of a list. */
const listDayOnlyIn = (map: z.infer<typeof ProofMapSchema>, keys: readonly string[]): boolean =>
  Object.entries(map).every(([key, proof]) => proof.stated_on === undefined || keys.includes(key));
export const FieldMetaMapSchema = ProofMapSchema.refine(
  (map) => listDayOnlyIn(map, []),
  'only the proof of a holder has the day of a list',
);
/** The proofs of an officeholder, of which the name's has the day of the list. */
export const HolderMetaMapSchema = ProofMapSchema.refine(
  (map) => listDayOnlyIn(map, ['person']),
  'only the proof of the name has the day of a list',
);

export type DerivedRule = z.infer<typeof DerivedRuleSchema>;
export type DerivedMark = z.infer<typeof DerivedMarkSchema>;
export type FieldConflict = z.infer<typeof FieldConflictSchema>;
export type FieldMetaRow = z.infer<typeof FieldMetaRowSchema>;
export type FieldMetaMap = z.infer<typeof FieldMetaMapSchema>;
