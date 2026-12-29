// Durable per-office refresh watch records (shadow mode): tracks every live office — including
// already-filled seats and offices without a scheduled election date — keyed by durable office
// identity rather than slug, partitioning known capacity into named (H), confirmed dated vacant
// (V@YYYY-MM-DD), and unresolved (U*n) slots while holding unknown-size and placeholder offices in
// an unresolved capacity pool (U*?) with zero numeric elected seats.
import {
  ElectionKindSchema,
  Hex64Schema,
  IsoDateSchema,
  IsoInstantSchema,
  RefIdSchema,
  SlugSchema,
  SourceKeySchema,
  StateCodeSchema,
} from '@citizenrun/shared';
import type { BElection, BOffice, BOfficeholder, FieldMetaRow } from '@citizenrun/shared';
import { z } from 'zod';
import type { SlugRegistry } from '../../lib/slug.ts';
import type { VacancyRow } from '../local/holders.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import { byteOrder, isCurrentHolder } from './output.ts';
import type { ElectRow } from './output.ts';

/** Shadow-mode output file names for office watch records and unresolved migrations. */
export const OFFICE_WATCH_FILES = {
  records: 'office_watch',
  migrations: 'office_watch_migrations',
} as const;

const URL_MAX = 2048;

function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

function cleanText(max: number) {
  return z
    .string()
    .min(1)
    .max(max)
    .refine((value) => !hasControlChar(value), 'control character');
}

function isValidPartialIsoDate(value: string): boolean {
  if (/^\d{4}$/u.test(value)) {
    const year = Number(value);
    return year >= 1789 && year <= 2200;
  }
  if (/^\d{4}-(0[1-9]|1[0-2])$/u.test(value)) {
    const year = Number(value.slice(0, 4));
    return year >= 1789 && year <= 2200;
  }
  if (/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/u.test(value)) {
    const parsed = new Date(`${value}T00:00:00.000Z`);
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
  }
  return false;
}

function isValidRouteUrl(value: string): boolean {
  if (value.length === 0 || value.length > URL_MAX || hasControlChar(value)) return false;
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    if (parsed.username !== '' || parsed.password !== '') return false;
    return parsed.hostname.includes('.');
  } catch {
    return false;
  }
}

/** ISO date preserving year (`YYYY`), month (`YYYY-MM`), or exact day (`YYYY-MM-DD`) precision. */
export const PartialIsoDateSchema = z
  .string()
  .min(4)
  .max(10)
  .refine(isValidPartialIsoDate, 'must be a valid YYYY, YYYY-MM, or YYYY-MM-DD date');

/** Validated http/https URL without credentials or control characters. */
export const RouteUrlSchema = z
  .string()
  .min(1)
  .max(URL_MAX)
  .refine(isValidRouteUrl, 'must be a valid http(s) URL without credentials');

/** Every monitored office fact domain tracked by the refresh watch. */
export const OFFICE_WATCH_FIELDS = [
  'office_exists',
  'holder',
  'party_or_nonpartisan',
  'term_and_next_election',
  'candidates',
  'last_result',
  'office_contact',
  'pay',
  'powers',
  'how_to_run',
  'votes',
  'campaign_money',
  'map',
  'photo',
  'committees',
  'meetings',
  'eligibility',
  'finance_disclosure',
] as const;

export const OfficeWatchFieldNameSchema = z.enum(OFFICE_WATCH_FIELDS);
export type OfficeWatchFieldName = z.infer<typeof OfficeWatchFieldNameSchema>;

export const OfficeWatchFieldPolicySchema = z.strictObject({
  field: OfficeWatchFieldNameSchema,
  reader: cleanText(60),
  first_source_rule: cleanText(300),
  second_source_rule: cleanText(300),
  trigger: cleanText(300),
  review_days: z.int().min(1).max(365),
  reject_rule: cleanText(300),
});
export type OfficeWatchFieldPolicy = z.infer<typeof OfficeWatchFieldPolicySchema>;

/** Canonical 18-field refresh policy catalog governing every office watch record. */
export const OFFICE_WATCH_FIELD_POLICIES: readonly OfficeWatchFieldPolicy[] = Object.freeze([
  {
    field: 'office_exists',
    reader: 's04-expand',
    first_source_rule: 'statute and charter by template key',
    second_source_rule: 'state unit register and dissolution orders',
    trigger: 'annexation merger abolition or map delta',
    review_days: 30,
    reject_rule: 'missing list alone',
  },
  {
    field: 'holder',
    reader: 's09-local',
    first_source_rule: 'dated roster with seat label',
    second_source_rule: 'sworn roll or signed qualification',
    trigger: 'death resignation removal move recall vacancy appointment or oath',
    review_days: 7,
    reject_rule: 'agenda or election alone',
  },
  {
    field: 'party_or_nonpartisan',
    reader: 's09-people',
    first_source_rule: 'explicit official ballot label for same race',
    second_source_rule: 'dated chamber list',
    trigger: 'label change or switch',
    review_days: 7,
    reject_rule: 'inference from donors or endorsements',
  },
  {
    field: 'term_and_next_election',
    reader: 's05-deadlines',
    first_source_rule: 'statute and district class',
    second_source_rule: 'clerk election proclamation or special writ',
    trigger: 'redistricting new writ or date revision',
    review_days: 7,
    reject_rule: 'whole-board reset',
  },
  {
    field: 'candidates',
    reader: 's08-filings',
    first_source_rule: 'registration then clerk filings',
    second_source_rule: 'certified ballot and amendments',
    trigger: 'first appearance amendment withdrawal removal reinstatement or cancellation',
    review_days: 1,
    reject_rule: 'disappearance or finance alone',
  },
  {
    field: 'last_result',
    reader: 's07-results',
    first_source_rule: 'certified contest by district and election',
    second_source_rule: 'canvass minutes and recount orders',
    trigger: 'precinct completion certification recount or contest order',
    review_days: 1,
    reject_rule: 'unofficial totals as final',
  },
  {
    field: 'office_contact',
    reader: 's06-contacts',
    first_source_rule: 'office directory',
    second_source_rule: 'official department masthead',
    trigger: 'directory change or returned link',
    review_days: 30,
    reject_rule: 'personal details',
  },
  {
    field: 'pay',
    reader: 's03-pay',
    first_source_rule: 'adopted salary schedule by fiscal period',
    second_source_rule: 'compensation commission minutes and budget',
    trigger: 'adoption effective day or new fiscal year',
    review_days: 30,
    reject_rule: 'aggregate department payroll',
  },
  {
    field: 'powers',
    reader: 's04-expand',
    first_source_rule: 'enabling statute',
    second_source_rule: 'amended charter and court order',
    trigger: 'effective amendment or charter revision',
    review_days: 30,
    reject_rule: 'another body with same title',
  },
  {
    field: 'how_to_run',
    reader: 's05-deadlines',
    first_source_rule: 'office filing track and official candidate guide',
    second_source_rule: 'clerk notices and changed petition forms',
    trigger: 'petition window fee signature deadline or special election',
    review_days: 1,
    reject_rule: 'wrong year track or timezone',
  },
  {
    field: 'votes',
    reader: 'records',
    first_source_rule: 'individual roll by member and chamber',
    second_source_rule: 'adopted minutes or corrected journal',
    trigger: 'meeting vote correction or session change',
    review_days: 1,
    reject_rule: 'absence treated as vote',
  },
  {
    field: 'campaign_money',
    reader: 's07-money',
    first_source_rule: 'official report by committee and period',
    second_source_rule: 'amendment index and candidate authorization',
    trigger: 'filing deadline amendment or termination',
    review_days: 1,
    reject_rule: 'duplicate amended reports or donor identities',
  },
  {
    field: 'map',
    reader: 's01-base',
    first_source_rule: 'effective district map by cycle',
    second_source_rule: 'adopted map ordinance and court order',
    trigger: 'plan adoption injunction or effective election',
    review_days: 30,
    reject_rule: 'old boundary on new contest',
  },
  {
    field: 'photo',
    reader: 's09-people',
    first_source_rule: 'licensed official portrait',
    second_source_rule: 'official profile image with rights',
    trigger: 'office or image hash changes',
    review_days: 30,
    reject_rule: 'unlicensed image or namesake',
  },
  {
    field: 'committees',
    reader: 'records',
    first_source_rule: 'chamber assignment roster',
    second_source_rule: 'organizing resolution and replacements',
    trigger: 'session start chair change or resignation',
    review_days: 7,
    reject_rule: 'previous session',
  },
  {
    field: 'meetings',
    reader: 'agenda',
    first_source_rule: 'body agenda and minutes index',
    second_source_rule: 'published government recording with time offset',
    trigger: 'new attachment or amended minutes',
    review_days: 1,
    reject_rule: 'scheduled attendance as presence',
  },
  {
    field: 'eligibility',
    reader: 's04-expand',
    first_source_rule: 'statutory qualifications and term limits',
    second_source_rule: 'official filing instructions',
    trigger: 'law effective date or completed term',
    review_days: 7,
    reject_rule: 'unsupported eligibility inference',
  },
  {
    field: 'finance_disclosure',
    reader: 'disclosures',
    first_source_rule: 'ethics register by filer role',
    second_source_rule: 'amended public form index',
    trigger: 'annual deadline or amendment',
    review_days: 7,
    reject_rule: 'private contact or unsupported identity',
  },
]);

/** Durable office identity independent of page slug. */
export const OfficeWatchIdentitySchema = z.strictObject({
  state: StateCodeSchema,
  jurisdiction_key: SourceKeySchema,
  role_key: cleanText(200),
  office_type_id: RefIdSchema,
  district_key: SourceKeySchema,
  map_vintage: cleanText(60).nullable(),
  term_group: cleanText(40).nullable(),
});
export type OfficeWatchIdentity = z.infer<typeof OfficeWatchIdentitySchema>;

/** Historical slug or identity redirect preserved for lookup continuity. */
export const SlugRedirectSchema = z.strictObject({
  from_slug: SlugSchema.nullable(),
  from_identity: cleanText(700),
  from_watch_key: cleanText(900).nullable(),
  recorded_at: IsoInstantSchema,
  reason: z.enum(['slug_transfer', 'slug_rename', 'registry_carryover']),
});
export type SlugRedirect = z.infer<typeof SlugRedirectSchema>;

/**
 * Strictly separated provenance timestamps: seen, printed, effective, certification, placement,
 * publication, and page observation are never collapsed into one field.
 */
export const ProofTimestampsSchema = z.strictObject({
  seen_at: IsoInstantSchema.nullable(),
  printed_on: PartialIsoDateSchema.nullable(),
  effective_on: IsoDateSchema.nullable(),
  certified_on: IsoDateSchema.nullable(),
  placed_at: IsoInstantSchema.nullable(),
  published_at: IsoInstantSchema.nullable(),
  page_observed_at: IsoInstantSchema.nullable(),
});
export type ProofTimestamps = z.infer<typeof ProofTimestampsSchema>;

export const WatchProofSchema = z.strictObject({
  source_url: RouteUrlSchema.nullable(),
  quote: cleanText(2000).nullable(),
  rule_citation: cleanText(300).nullable(),
  content_hash: Hex64Schema.nullable(),
  timestamps: ProofTimestampsSchema,
  /** True whenever a source claim carries a URL without a printed date on the claim block. */
  undated_review_required: z.boolean(),
});
export type WatchProof = z.infer<typeof WatchProofSchema>;

export const SourceRouteKindSchema = z.enum([
  'roster',
  'oath',
  'departures',
  'directory',
  'term_month',
  'seat_review',
  'office_lead',
  'body_lead',
  'unit_lead',
  'result_lead',
  'holder_lead',
  'structure_lead',
  'filing_register',
  'statute',
  'other',
]);
export type SourceRouteKind = z.infer<typeof SourceRouteKindSchema>;

export const SourceRouteRecurrenceSchema = z.enum(['recheck', 'reader', 'once', 'unproven']);
export type SourceRouteRecurrence = z.infer<typeof SourceRouteRecurrenceSchema>;

export const SourceRouteSchema = z.strictObject({
  /** Durable normalized route key: publisher|normalized_route|scope|version. */
  route_key: cleanText(1200),
  publisher: cleanText(255),
  url: RouteUrlSchema,
  normalized_route: cleanText(1000),
  scope: cleanText(200),
  version: cleanText(120).nullable(),
  reader: cleanText(120).nullable(),
  kind: SourceRouteKindSchema,
  recurrence: SourceRouteRecurrenceSchema,
  /** Recheck and reader status never imply automatic renewal. */
  automatic_renewal: z.literal(false),
});
export type SourceRoute = z.infer<typeof SourceRouteSchema>;

export const OrderedRoutesSchema = z
  .strictObject({
    primary: SourceRouteSchema.nullable(),
    secondary: SourceRouteSchema.nullable(),
    route_count: z.int().min(0).max(2),
    /** True when both routes belong to the same publisher and therefore share failure risk. */
    shared_failure_risk: z.boolean(),
  })
  .refine(
    (routes) =>
      routes.route_count ===
      (routes.primary === null ? 0 : 1) + (routes.secondary === null ? 0 : 1),
    'route_count must match present primary and secondary routes',
  )
  .refine(
    (routes) => !(routes.primary === null && routes.secondary !== null),
    'secondary route requires a primary route',
  )
  .refine(
    (routes) =>
      routes.primary === null ||
      routes.secondary === null ||
      routes.primary.route_key !== routes.secondary.route_key,
    'primary and secondary routes must have distinct route keys',
  );
export type OrderedRoutes = z.infer<typeof OrderedRoutesSchema>;

export const NamedSlotSchema = z.strictObject({
  kind: z.literal('named'),
  marker: z.literal('H'),
  person_key: SourceKeySchema,
  seat_id: cleanText(100).nullable(),
  membership_scope: z.enum(['division', 'body_pool']),
  since: IsoDateSchema.nullable(),
  term_end: PartialIsoDateSchema.nullable(),
  term_ended_on: IsoDateSchema.nullable(),
  proof: WatchProofSchema,
  field_policy_ids: z.array(OfficeWatchFieldNameSchema).min(1),
  routes: OrderedRoutesSchema,
});
export type NamedSlot = z.infer<typeof NamedSlotSchema>;

export const VacantSlotSchema = z.strictObject({
  kind: z.literal('vacant'),
  marker: z.string().regex(/^V@\d{4}-\d{2}-\d{2}$/u),
  vacant_since: IsoDateSchema,
  seat_id: cleanText(100).nullable(),
  authority: cleanText(200).nullable(),
  proof: WatchProofSchema,
  field_policy_ids: z.array(OfficeWatchFieldNameSchema).min(1),
  routes: OrderedRoutesSchema,
});
export type VacantSlot = z.infer<typeof VacantSlotSchema>;

export const UnresolvedMultiplicityPoolSchema = z.strictObject({
  kind: z.literal('unresolved_multiplicity'),
  marker: z.string().regex(/^U\*[1-9]\d*$/u),
  count: z.int().min(1).max(1000),
  capacity_known: z.literal(true),
  placeholder: z.literal(false),
  proof: WatchProofSchema,
  field_policy_ids: z.array(OfficeWatchFieldNameSchema).min(1),
  routes: OrderedRoutesSchema,
  reasons: z.array(cleanText(120)),
});

export const UnresolvedCapacityPoolSchema = z.strictObject({
  kind: z.literal('unresolved_capacity'),
  marker: z.literal('U*?'),
  count: z.null(),
  capacity_known: z.literal(false),
  placeholder: z.boolean(),
  proof: WatchProofSchema,
  field_policy_ids: z.array(OfficeWatchFieldNameSchema).min(1),
  routes: OrderedRoutesSchema,
  reasons: z.array(cleanText(120)).min(1),
});

export const UnresolvedPoolSchema = z.discriminatedUnion('kind', [
  UnresolvedMultiplicityPoolSchema,
  UnresolvedCapacityPoolSchema,
]);
export type UnresolvedPool = z.infer<typeof UnresolvedPoolSchema>;

export const HeldObservationReasonSchema = z.enum([
  'placeholder_assignment_blocked',
  'unknown_capacity_hold',
  'capacity_overflow',
  'undated_vacancy_claim',
  'seat_conflict',
  'duplicate_person',
  'review_selection_scope',
]);
export type HeldObservationReason = z.infer<typeof HeldObservationReasonSchema>;

export const HeldObservationSchema = z.strictObject({
  observation_kind: z.enum(['holder', 'vacancy']),
  reason: HeldObservationReasonSchema,
  person_key: SourceKeySchema.nullable(),
  seat_id: cleanText(100).nullable(),
  vacant_since: IsoDateSchema.nullable(),
  proof: WatchProofSchema,
  detail: cleanText(300),
});
export type HeldObservation = z.infer<typeof HeldObservationSchema>;

export const PendingWinnerSchema = z.strictObject({
  person_key: SourceKeySchema,
  result_key: SourceKeySchema,
  election_date: IsoDateSchema,
  takes_office_on: IsoDateSchema.nullable(),
  basis: z.enum(['cited_term_start', 'window_start', 'unknown_start']),
  proof: WatchProofSchema,
});
export type PendingWinner = z.infer<typeof PendingWinnerSchema>;

export const NoFilingCertificateSchema = z.strictObject({
  contest_key: SourceKeySchema,
  election_date: IsoDateSchema,
  certified_on: IsoDateSchema,
  tracks_closed_on: IsoDateSchema,
  source_url: RouteUrlSchema.nullable(),
});
export type NoFilingCertificate = z.infer<typeof NoFilingCertificateSchema>;

export const AppointmentRecordSchema = z.strictObject({
  person_key: SourceKeySchema,
  naming_authority: cleanText(200),
  appointed_on: IsoDateSchema,
  effective_on: IsoDateSchema,
  remainder_ends_on: PartialIsoDateSchema.nullable(),
  proof: WatchProofSchema,
});
export type AppointmentRecord = z.infer<typeof AppointmentRecordSchema>;

export const DissolutionOrderSchema = z.strictObject({
  status: z.enum(['inactive', 'dissolved']),
  order_date: IsoDateSchema,
  effective_on: IsoDateSchema,
  authority: cleanText(200),
  source_url: RouteUrlSchema.nullable(),
});
export type DissolutionOrder = z.infer<typeof DissolutionOrderSchema>;

export const FieldWatchSchema = z
  .strictObject({
    field: OfficeWatchFieldNameSchema,
    reader: cleanText(60),
    status: z.enum(['active', 'excluded', 'not_applicable', 'temporarily_blocked']),
    exclusion_reason: cleanText(300).nullable(),
    exclusion_proof_url: RouteUrlSchema.nullable(),
    review_days: z.int().min(1).max(365),
    effective_review_days: z.int().min(1).max(365),
    overdue_override: z.boolean(),
    proof: WatchProofSchema,
    routes: OrderedRoutesSchema,
  })
  .refine(
    (watch) => watch.status === 'active' || watch.exclusion_reason !== null,
    'excluded, not_applicable, or temporarily_blocked field watch requires a reason',
  );
export type FieldWatch = z.infer<typeof FieldWatchSchema>;

export const ElectionScheduleStateSchema = z.strictObject({
  has_scheduled_date: z.boolean(),
  next_election_date: IsoDateSchema.nullable(),
  next_election_kind: ElectionKindSchema.nullable(),
  expected_event_overdue: z.boolean(),
  pending_winners: z.array(PendingWinnerSchema),
  no_filing_certificates: z.array(NoFilingCertificateSchema),
});
export type ElectionScheduleState = z.infer<typeof ElectionScheduleStateSchema>;

export const OfficeWatchRecordSchema = z
  .strictObject({
    watch_key: cleanText(900),
    identity: OfficeWatchIdentitySchema,
    legacy_identity: cleanText(700),
    slug: SlugSchema.nullable(),
    missing_slug: z.boolean(),
    redirects: z.array(SlugRedirectSchema),
    lifecycle: z.enum(['active', 'retired_rebind_required', 'dissolved']),
    rebind_required: z.boolean(),
    pending_migration_ids: z.array(cleanText(200)),
    watch_active: z.boolean(),
    discovery_active: z.boolean(),
    capacity_mode: z.enum(['sized', 'unknown_size', 'placeholder']),
    sized_slots: z.int().min(1).max(1000).nullable(),
    body_size: z.int().min(1).max(1000).nullable(),
    selection_scope: z.enum(['elected', 'partial_election', 'party', 'review']),
    party_gate: z.boolean(),
    fallback_strategy: z.enum(['individual', 'board', 'party']),
    signal: z.enum(['transition', 'event', 'discover']),
    target_days: z.int().min(1).max(30),
    silence_days: z.int().min(1).max(90),
    named_slots: z.array(NamedSlotSchema),
    vacant_slots: z.array(VacantSlotSchema),
    unresolved_pool: UnresolvedPoolSchema.nullable(),
    seat_states: z.array(cleanText(40)).min(1),
    held_observations: z.array(HeldObservationSchema),
    election_schedule: ElectionScheduleStateSchema,
    appointments: z.array(AppointmentRecordSchema),
    dissolution_order: DissolutionOrderSchema.nullable(),
    routes: OrderedRoutesSchema,
    proof: WatchProofSchema,
    field_watches: z.array(FieldWatchSchema).length(OFFICE_WATCH_FIELDS.length),
    edition_version: cleanText(120).nullable(),
    updated_at: IsoInstantSchema,
  })
  .refine(
    (record) => record.missing_slug === (record.slug === null),
    'missing_slug must mirror slug === null',
  )
  .refine(
    (record) =>
      record.capacity_mode === 'sized'
        ? record.sized_slots !== null &&
          record.sized_slots ===
            record.named_slots.length +
              record.vacant_slots.length +
              (record.unresolved_pool?.kind === 'unresolved_multiplicity'
                ? record.unresolved_pool.count
                : 0) &&
          record.unresolved_pool?.kind !== 'unresolved_capacity'
        : record.sized_slots === null &&
          record.named_slots.length === 0 &&
          record.vacant_slots.length === 0 &&
          record.unresolved_pool?.kind === 'unresolved_capacity' &&
          record.seat_states.length === 1 &&
          record.seat_states[0] === 'U*?',
    'sized slots and unresolved pools must balance and placeholders never hold numeric seats',
  )
  .refine(
    (record) => record.lifecycle !== 'active' || (record.watch_active && record.discovery_active),
    'active office watch records must keep both watch and discovery active',
  );
export type OfficeWatchRecord = z.infer<typeof OfficeWatchRecordSchema>;

export const UnresolvedMigrationKindSchema = z.enum([
  'split',
  'merger',
  'changed_division',
  'map_vintage_changed',
  'missing_identifier',
  'disappeared_without_order',
  'duplicate_input_collision',
]);
export type UnresolvedMigrationKind = z.infer<typeof UnresolvedMigrationKindSchema>;

export const UnresolvedMigrationSchema = z.strictObject({
  migration_id: cleanText(200),
  kind: UnresolvedMigrationKindSchema,
  rebind_required: z.literal(true),
  state: StateCodeSchema.nullable(),
  from_watch_keys: z.array(cleanText(900)),
  to_watch_keys: z.array(cleanText(900)),
  from_slugs: z.array(cleanText(120)),
  to_slugs: z.array(cleanText(120)),
  historical_observations_retained: z.boolean(),
  detail: cleanText(500),
  detected_at: IsoInstantSchema,
});
export type UnresolvedMigration = z.infer<typeof UnresolvedMigrationSchema>;

export type ProofTimestampsInput = {
  readonly seen_at?: string | null | undefined;
  readonly printed_on?: string | null | undefined;
  readonly effective_on?: string | null | undefined;
  readonly certified_on?: string | null | undefined;
  readonly placed_at?: string | null | undefined;
  readonly published_at?: string | null | undefined;
  readonly page_observed_at?: string | null | undefined;
};

export type WatchProofInput = {
  readonly source_url?: string | null | undefined;
  readonly quote?: string | null | undefined;
  readonly rule_citation?: string | null | undefined;
  readonly content_hash?: string | null | undefined;
  readonly timestamps?: ProofTimestampsInput | undefined;
};

export type SourceRouteInput = {
  readonly url: string;
  readonly scope: string;
  readonly version?: string | null | undefined;
  readonly reader?: string | null | undefined;
  readonly kind: SourceRouteKind;
  readonly recurrence?: SourceRouteRecurrence | undefined;
  readonly publisher?: string | undefined;
};

export type OfficeWatchOfficeInput = {
  readonly state?: string | null | undefined;
  readonly jurisdiction_key?: string | null | undefined;
  readonly jurisdiction_kind?: OfficeRefRow['jurisdiction_kind'] | null | undefined;
  readonly template_key?: string | null | undefined;
  readonly office_type_id?: string | null | undefined;
  readonly district_key?: string | null | undefined;
  readonly map_vintage?: string | null | undefined;
  readonly term_group?: string | null | undefined;
  readonly legacy_identity?: string | null | undefined;
  readonly slug?: string | null | undefined;
  readonly slug_from?: string | null | undefined;
  readonly placeholder?: boolean | undefined;
  readonly seat_count_known?: boolean | undefined;
  readonly seats_known?: boolean | null | undefined;
  readonly seats?: number | null | undefined;
  readonly body_size?: number | null | undefined;
  readonly elected_in_part?: boolean | undefined;
  readonly selection_scope?: 'elected' | 'partial_election' | 'party' | 'review' | undefined;
  readonly body_page_url?: string | null | undefined;
  readonly contact_url?: string | null | undefined;
  readonly proof?: WatchProofInput | undefined;
};

export type WatchHolderObservation = {
  readonly office_lookup: string;
  readonly person_key: string;
  readonly seat_id?: string | null | undefined;
  readonly membership_scope?: 'division' | 'body_pool' | undefined;
  readonly since?: string | null | undefined;
  readonly term_end?: string | null | undefined;
  readonly term_ended_on?: string | null | undefined;
  readonly until?: string | null | undefined;
  readonly proof?: WatchProofInput | undefined;
  readonly routes?: readonly SourceRouteInput[] | undefined;
};

export type WatchVacancyObservation = {
  readonly office_lookup: string;
  readonly vacant_since?: string | null | undefined;
  readonly seat_id?: string | null | undefined;
  readonly authority?: string | null | undefined;
  readonly proof?: WatchProofInput | undefined;
  readonly routes?: readonly SourceRouteInput[] | undefined;
};

export type WatchElectionInput = {
  readonly office_lookup: string;
  readonly election_date: string;
  readonly kind: BElection['kind'];
};

export type PendingWinnerInput = {
  readonly office_lookup: string;
  readonly person_key: string;
  readonly result_key: string;
  readonly election_date: string;
  readonly takes_office_on: string | null;
  readonly basis: 'cited_term_start' | 'window_start' | 'unknown_start';
  readonly proof?: WatchProofInput | undefined;
};

export type NoFilingCertificateInput = {
  readonly office_lookup: string;
  readonly contest_key: string;
  readonly election_date: string;
  readonly certified_on: string;
  readonly tracks_closed_on: string;
  readonly source_url?: string | null | undefined;
};

export type AppointmentInput = {
  readonly office_lookup: string;
  readonly person_key: string;
  readonly naming_authority: string;
  readonly appointed_on: string;
  readonly effective_on: string;
  readonly remainder_ends_on?: string | null | undefined;
  readonly proof?: WatchProofInput | undefined;
};

export type DissolutionOrderInput = {
  readonly office_lookup: string;
  readonly status: 'inactive' | 'dissolved';
  readonly order_date: string;
  readonly effective_on: string;
  readonly authority: string;
  readonly source_url?: string | null | undefined;
};

export type UpsertOfficeWatchInput = {
  readonly now: string;
  readonly today: string;
  readonly editionVersion?: string | null | undefined;
  readonly offices: readonly OfficeWatchOfficeInput[];
  readonly previousRecords?: readonly OfficeWatchRecord[] | undefined;
  readonly previousMigrations?: readonly UnresolvedMigration[] | undefined;
  readonly previousSlugRegistry?: SlugRegistry | undefined;
  readonly resolvedMigrationIds?: ReadonlySet<string> | undefined;
  readonly holders?: readonly WatchHolderObservation[] | undefined;
  readonly vacancies?: readonly WatchVacancyObservation[] | undefined;
  readonly elections?: readonly WatchElectionInput[] | undefined;
  readonly pendingWinners?: readonly PendingWinnerInput[] | undefined;
  readonly noFilingCertificates?: readonly NoFilingCertificateInput[] | undefined;
  readonly appointments?: readonly AppointmentInput[] | undefined;
  readonly dissolutionOrders?: readonly DissolutionOrderInput[] | undefined;
  readonly routesByOffice?: ReadonlyMap<string, readonly SourceRouteInput[]> | undefined;
  readonly fieldProofsByOffice?:
    | ReadonlyMap<string, Readonly<Partial<Record<OfficeWatchFieldName, WatchProofInput>>>>
    | undefined;
  readonly blockedFieldsByOffice?:
    ReadonlyMap<string, Readonly<Partial<Record<OfficeWatchFieldName, string>>>> | undefined;
  readonly inapplicableFieldsByOffice?:
    ReadonlyMap<string, Readonly<Partial<Record<OfficeWatchFieldName, string>>>> | undefined;
  readonly transitionKeys?: ReadonlySet<string> | undefined;
  readonly overdueKeys?: ReadonlySet<string> | undefined;
};

export type OfficeWatchSummary = {
  readonly total_records: number;
  readonly active_offices: number;
  readonly retired_rebind_offices: number;
  readonly dissolved_offices: number;
  readonly missing_slug_offices: number;
  readonly sized_offices: number;
  readonly unknown_size_offices: number;
  readonly placeholder_offices: number;
  readonly filled_active_offices: number;
  readonly unscheduled_active_offices: number;
  readonly total_sized_slots: number;
  readonly total_named_slots: number;
  readonly total_vacant_slots: number;
  readonly total_unresolved_slots: number;
  readonly assigned_placeholders: number;
  readonly duplicate_watch_keys: number;
  readonly shared_publisher_route_offices: number;
  readonly zero_route_offices: number;
  readonly one_route_offices: number;
  readonly two_route_offices: number;
  readonly unresolved_migrations: number;
  readonly rebind_required_offices: number;
  readonly slots_balanced: boolean;
};

export type UpsertOfficeWatchResult = {
  readonly records: readonly OfficeWatchRecord[];
  readonly unresolvedMigrations: readonly UnresolvedMigration[];
  readonly slugLookup: ReadonlyMap<string, string>;
  readonly summary: OfficeWatchSummary;
};

export type OfficeWatchAuditResult = {
  readonly passed: boolean;
  readonly failures: readonly string[];
  readonly summary: OfficeWatchSummary;
};

const MULTI_TENANT_PUBLISHER_DOMAINS: ReadonlySet<string> = new Set([
  'govoffice.com',
  'govoffice2.com',
  'govoffice3.com',
  'civicplus.com',
  'civiclive.com',
  'schoolaccess.net',
  'legistar.com',
  'granicus.com',
  'boarddocs.com',
  'simbli.eboardsolutions.com',
  'eboardsolutions.com',
  'arcgis.com',
  'socrata.com',
  'revize.com',
  'municode.com',
  'ecode360.com',
]);

const WHOLE_UNIT_TIGER = /^tiger:(?:county|place|cousub|concity|unsd|elsd|scsd):\d+$/u;
const WARD_DISTRICT_KEY = /^ward:[^:]+:(.+)$/u;

/** Canonical durable office watch key incorporating map vintage and term group. */
export function officeWatchKey(identity: OfficeWatchIdentity): string {
  return [
    identity.state,
    identity.jurisdiction_key,
    identity.role_key,
    identity.district_key,
    `map=${identity.map_vintage ?? ''}`,
    `tg=${identity.term_group ?? ''}`,
  ].join('|');
}

/** Legacy 3-part office identity used by slug registries and `slug_from`. */
export function legacyOfficeIdentity(
  jurisdictionKey: string,
  roleKey: string,
  districtKey: string,
): string {
  return `${jurisdictionKey}|${roleKey}|${districtKey}`;
}

/**
 * Effective freshness review interval for a field: the shorter of its field policy interval and
 * the office's silence threshold, overridden to 1 day when an expected event is overdue.
 */
export function effectiveFieldReviewDays(
  fieldReviewDays: number,
  officeSilenceDays: number,
  overdueByDay: boolean,
): number {
  if (overdueByDay) return 1;
  return Math.max(1, Math.min(fieldReviewDays, officeSilenceDays));
}

/** Normalized lowercase hostname with leading `www.` removed. */
export function normalizePublisher(urlOrHost: string): string {
  let host = urlOrHost.trim().toLowerCase();
  if (host.includes('://')) {
    try {
      host = new URL(host).hostname.toLowerCase();
    } catch {
      return '';
    }
  }
  host = host.replace(/\.+$/u, '');
  if (host.startsWith('www.')) {
    host = host.slice(4);
  }
  return host;
}

/**
 * Publisher failure boundary for comparing whether two routes share publisher failure risk.
 * Preserves civic `.state.<st>.us`, `.k12.<st>.us`, `.co.<st>.us`, `.ci.<st>.us`, and multi-tenant
 * hosting subdomains so distinct agencies or tenants are not falsely collapsed while subdomains of
 * the same government body (e.g. `clerk.house.gov` and `house.gov`) share one publisher boundary.
 */
export function publisherFailureDomain(urlOrHost: string): string {
  const host = normalizePublisher(urlOrHost);
  if (host === '') return '';
  const labels = host.split('.').filter((part) => part.length > 0);
  if (labels.length <= 2) return host;
  const lastTwo = `${labels.at(-2) ?? ''}.${labels.at(-1) ?? ''}`;
  if (MULTI_TENANT_PUBLISHER_DOMAINS.has(lastTwo)) {
    return host;
  }
  if (labels.at(-1) === 'us' && labels.length >= 4) {
    const third = labels.at(-3) ?? '';
    if (['state', 'k12', 'co', 'ci', 'lib', 'dst', 'cc', 'tec', 'cog'].includes(third)) {
      return labels.slice(-4).join('.');
    }
  }
  return lastTwo;
}

/** True when two routes share the same publisher and therefore carry shared failure risk. */
export function sharesPublisherFailureRisk(first: string, second: string): boolean {
  const firstHost = normalizePublisher(first);
  const secondHost = normalizePublisher(second);
  if (firstHost === '' || secondHost === '') return false;
  if (firstHost === secondHost) return true;
  return publisherFailureDomain(firstHost) === publisherFailureDomain(secondHost);
}

/** Canonical normalized route string (`origin + pathname + sorted query`, without fragment). */
export function normalizeRouteAddress(rawUrl: string): string {
  const parsed = new URL(rawUrl);
  const host = normalizePublisher(parsed.hostname);
  const port = parsed.port === '' ? '' : `:${parsed.port}`;
  const path = parsed.pathname === '/' ? '/' : parsed.pathname.replace(/\/+$/u, '');
  const params = [...parsed.searchParams.entries()].sort(
    ([ka, va], [kb, vb]) => byteOrder(ka, kb) || byteOrder(va, vb),
  );
  const query =
    params.length === 0
      ? ''
      : `?${params.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&')}`;
  return `${parsed.protocol}//${host}${port}${path}${query}`;
}

/** Builds a durable normalized source route keyed by publisher, normalized route, scope, and version. */
export function normalizeSourceRoute(input: SourceRouteInput): SourceRoute {
  const validUrl = RouteUrlSchema.parse(input.url.trim());
  const publisher = normalizePublisher(input.publisher ?? validUrl);
  const normalizedRoute = normalizeRouteAddress(validUrl);
  const scope = input.scope.trim();
  const version = input.version?.trim() ? input.version.trim() : null;
  const reader = input.reader?.trim() ? input.reader.trim() : null;
  const recurrence = input.recurrence ?? 'unproven';
  const routeKey = `${publisher}|${normalizedRoute}|${scope}|${version ?? 'unversioned'}`;
  return SourceRouteSchema.parse({
    route_key: routeKey,
    publisher,
    url: validUrl,
    normalized_route: normalizedRoute,
    scope,
    version,
    reader,
    kind: input.kind,
    recurrence,
    automatic_renewal: false,
  });
}

/**
 * Selects up to two ordered source routes, deduplicating by durable `route_key`. Prefers a second
 * route from an independent publisher when one is present; when only a same-publisher second route
 * is available, retains it and explicitly flags `shared_failure_risk: true`.
 */
export function selectOrderedRoutes(candidates: readonly SourceRouteInput[]): OrderedRoutes {
  const unique: SourceRoute[] = [];
  const seenKeys = new Set<string>();
  for (const candidate of candidates) {
    if (!isValidRouteUrl(candidate.url.trim())) continue;
    const normalized = normalizeSourceRoute(candidate);
    if (seenKeys.has(normalized.route_key)) continue;
    seenKeys.add(normalized.route_key);
    unique.push(normalized);
  }
  const primary = unique[0] ?? null;
  if (primary === null) {
    return {
      primary: null,
      secondary: null,
      route_count: 0,
      shared_failure_risk: false,
    };
  }
  const rest = unique.slice(1);
  const independent = rest.find(
    (route) => !sharesPublisherFailureRisk(primary.publisher, route.publisher),
  );
  const secondary = independent ?? rest[0] ?? null;
  const sharedRisk =
    secondary !== null && sharesPublisherFailureRisk(primary.publisher, secondary.publisher);
  return OrderedRoutesSchema.parse({
    primary,
    secondary,
    route_count: secondary === null ? 1 : 2,
    shared_failure_risk: sharedRisk,
  });
}

export function emptyProofTimestamps(): ProofTimestamps {
  return {
    seen_at: null,
    printed_on: null,
    effective_on: null,
    certified_on: null,
    placed_at: null,
    published_at: null,
    page_observed_at: null,
  };
}

export function emptyWatchProof(): WatchProof {
  return {
    source_url: null,
    quote: null,
    rule_citation: null,
    content_hash: null,
    timestamps: emptyProofTimestamps(),
    undated_review_required: false,
  };
}

/** Normalizes a proof input without collapsing any of the seven distinct timestamp fields. */
export function normalizeWatchProof(input: WatchProofInput | null | undefined): WatchProof {
  if (input === null || input === undefined) {
    return emptyWatchProof();
  }
  const rawUrl = input.source_url?.trim() ?? null;
  const sourceUrl = rawUrl !== null && isValidRouteUrl(rawUrl) ? rawUrl : null;
  const timestamps: ProofTimestamps = ProofTimestampsSchema.parse({
    seen_at: input.timestamps?.seen_at ?? null,
    printed_on: input.timestamps?.printed_on ?? null,
    effective_on: input.timestamps?.effective_on ?? null,
    certified_on: input.timestamps?.certified_on ?? null,
    placed_at: input.timestamps?.placed_at ?? null,
    published_at: input.timestamps?.published_at ?? null,
    page_observed_at: input.timestamps?.page_observed_at ?? null,
  });
  return WatchProofSchema.parse({
    source_url: sourceUrl,
    quote: input.quote?.trim() ? input.quote.trim() : null,
    rule_citation: input.rule_citation?.trim() ? input.rule_citation.trim() : null,
    content_hash: input.content_hash ?? null,
    timestamps,
    undated_review_required: sourceUrl !== null && timestamps.printed_on === null,
  });
}

function newerString(a: string | null, b: string | null): string | null {
  if (a === null) return b;
  if (b === null) return a;
  return a >= b ? a : b;
}

/**
 * Merges a previous proof with a newer observation while enforcing two invariants:
 * 1. Seen, printed, effective, certification, placement, publication, and page observation times
 *    stay strictly separate.
 * 2. An unchanged download (`content_hash` equal on the same URL) may advance `seen_at` or
 *    `page_observed_at`, but NEVER resets or fabricates `printed_on`.
 */
export function mergeWatchProof(
  previous: WatchProof | null,
  incoming: WatchProof | null,
): WatchProof {
  if (previous === null && incoming === null) return emptyWatchProof();
  if (previous === null) return incoming ?? emptyWatchProof();
  if (incoming === null) return previous;
  const hasIncomingClaim =
    incoming.source_url !== null ||
    incoming.quote !== null ||
    incoming.rule_citation !== null ||
    incoming.content_hash !== null ||
    Object.values(incoming.timestamps).some((value) => value !== null);
  if (!hasIncomingClaim) return previous;

  const sameUnchangedDownload =
    previous.source_url !== null &&
    incoming.source_url === previous.source_url &&
    previous.content_hash !== null &&
    incoming.content_hash === previous.content_hash;

  const printedOn = sameUnchangedDownload
    ? previous.timestamps.printed_on
    : (incoming.timestamps.printed_on ?? previous.timestamps.printed_on);

  const sourceUrl = incoming.source_url ?? previous.source_url;
  const timestamps: ProofTimestamps = {
    seen_at: newerString(previous.timestamps.seen_at, incoming.timestamps.seen_at),
    printed_on: printedOn,
    effective_on: incoming.timestamps.effective_on ?? previous.timestamps.effective_on,
    certified_on: incoming.timestamps.certified_on ?? previous.timestamps.certified_on,
    placed_at: newerString(previous.timestamps.placed_at, incoming.timestamps.placed_at),
    published_at: newerString(previous.timestamps.published_at, incoming.timestamps.published_at),
    page_observed_at: newerString(
      previous.timestamps.page_observed_at,
      incoming.timestamps.page_observed_at,
    ),
  };

  return WatchProofSchema.parse({
    source_url: sourceUrl,
    quote: incoming.quote ?? previous.quote,
    rule_citation: incoming.rule_citation ?? previous.rule_citation,
    content_hash: incoming.content_hash ?? previous.content_hash,
    timestamps,
    undated_review_required: sourceUrl !== null && timestamps.printed_on === null,
  });
}

function canonicalDivisionSlot(unitKey: string, districtKey: string): string {
  const fallbackPrefix = `parent_fallback:${unitKey}:`;
  if (districtKey.startsWith(fallbackPrefix)) {
    const label = districtKey.slice(fallbackPrefix.length);
    return label === 'all' ? 'whole-unit' : `sub:${label}`;
  }
  const ward = WARD_DISTRICT_KEY.exec(districtKey);
  if (ward?.[1] !== undefined) {
    return `sub:${ward[1]}`;
  }
  if (districtKey === `county_approx:${unitKey}` || WHOLE_UNIT_TIGER.test(districtKey)) {
    return 'whole-unit';
  }
  return districtKey;
}

function inferStateCode(input: OfficeWatchOfficeInput): string | null {
  if (input.state !== undefined && input.state !== null) {
    const normalized = input.state.trim().toUpperCase();
    if (StateCodeSchema.safeParse(normalized).success) return normalized;
  }
  if (input.jurisdiction_key !== undefined && input.jurisdiction_key !== null) {
    const stateMatch = /^state:([A-Z]{2})$/u.exec(input.jurisdiction_key.trim());
    if (stateMatch?.[1] !== undefined) return stateMatch[1];
  }
  if (input.slug !== undefined && input.slug !== null) {
    const slugMatch = /^([a-z]{2})-/u.exec(input.slug.trim());
    if (slugMatch?.[1] !== undefined) return slugMatch[1].toUpperCase();
  }
  return null;
}

function parseValidatedIdentity(input: OfficeWatchOfficeInput):
  | {
      readonly ok: true;
      readonly identity: OfficeWatchIdentity;
      readonly watchKey: string;
      readonly legacyIdentity: string;
      readonly slug: string | null;
    }
  | {
      readonly ok: false;
      readonly missingFields: readonly string[];
      readonly state: string | null;
    } {
  const state = inferStateCode(input);
  const jurisdictionKey = input.jurisdiction_key?.trim() || null;
  const officeTypeId = input.office_type_id?.trim() || null;
  const templateKey = input.template_key?.trim() || null;
  const roleKey = templateKey ?? officeTypeId;
  const districtKey = input.district_key?.trim() || null;
  const mapVintage = input.map_vintage?.trim() ? input.map_vintage.trim() : null;
  const termGroup = input.term_group?.trim() ? input.term_group.trim() : null;

  const missing: string[] = [];
  if (state === null) missing.push('state');
  if (jurisdictionKey === null) missing.push('jurisdiction_key');
  if (officeTypeId === null || !RefIdSchema.safeParse(officeTypeId).success) {
    missing.push('office_type_id');
  }
  if (roleKey === null) missing.push('role_key');
  if (districtKey === null) missing.push('district_key');

  if (missing.length > 0) {
    return { ok: false, missingFields: missing, state };
  }

  const parsedIdentity = OfficeWatchIdentitySchema.safeParse({
    state,
    jurisdiction_key: jurisdictionKey,
    role_key: roleKey,
    office_type_id: officeTypeId,
    district_key: districtKey,
    map_vintage: mapVintage,
    term_group: termGroup,
  });
  if (!parsedIdentity.success) {
    return { ok: false, missingFields: ['invalid_identity_format'], state };
  }

  const rawSlug = input.slug?.trim() || null;
  const slug = rawSlug !== null && SlugSchema.safeParse(rawSlug).success ? rawSlug : null;
  const watchKey = officeWatchKey(parsedIdentity.data);
  const legacyIdentity =
    input.legacy_identity?.trim() ||
    legacyOfficeIdentity(
      parsedIdentity.data.jurisdiction_key,
      input.placeholder === true && templateKey === null
        ? 'placeholder'
        : parsedIdentity.data.role_key,
      parsedIdentity.data.district_key,
    );

  return {
    ok: true,
    identity: parsedIdentity.data,
    watchKey,
    legacyIdentity,
    slug,
  };
}

function isPartyOffice(
  officeTypeId: string,
  jurisdictionKind: OfficeRefRow['jurisdiction_kind'] | null | undefined,
): boolean {
  return (
    jurisdictionKind === 'party' ||
    officeTypeId === 'party-committee' ||
    officeTypeId === 'party-precinct-committee'
  );
}

function determineCapacityMode(input: OfficeWatchOfficeInput): {
  readonly mode: 'sized' | 'unknown_size' | 'placeholder';
  readonly sizedSlots: number | null;
} {
  if (input.placeholder === true) {
    return { mode: 'placeholder', sizedSlots: null };
  }
  if (input.seat_count_known === false || input.seats_known === false) {
    return { mode: 'unknown_size', sizedSlots: null };
  }
  if (
    input.seats === undefined ||
    input.seats === null ||
    !Number.isInteger(input.seats) ||
    input.seats < 1
  ) {
    return { mode: 'unknown_size', sizedSlots: null };
  }
  return { mode: 'sized', sizedSlots: input.seats };
}

function lookupForOffice<T>(
  map: ReadonlyMap<string, readonly T[]>,
  keys: readonly (string | null | undefined)[],
): T[] {
  const out: T[] = [];
  const seen = new Set<string>();
  for (const key of keys) {
    if (key === null || key === undefined || key === '' || seen.has(key)) continue;
    seen.add(key);
    const items = map.get(key);
    if (items !== undefined) out.push(...items);
  }
  return out;
}

function hasAnyKey(
  set: ReadonlySet<string> | undefined,
  keys: readonly (string | null | undefined)[],
): boolean {
  if (set === undefined) return false;
  for (const key of keys) {
    if (key !== null && key !== undefined && key !== '' && set.has(key)) return true;
  }
  return false;
}

function indexByLookup<T extends { readonly office_lookup: string }>(
  rows: readonly T[] | undefined,
): ReadonlyMap<string, readonly T[]> {
  const map = new Map<string, T[]>();
  for (const row of rows ?? []) {
    const list = map.get(row.office_lookup) ?? [];
    list.push(row);
    map.set(row.office_lookup, list);
  }
  return map;
}

function partitionSlots(input: {
  readonly capacityMode: 'sized' | 'unknown_size' | 'placeholder';
  readonly sizedSlots: number | null;
  readonly selectionScope: 'elected' | 'partial_election' | 'party' | 'review';
  readonly today: string;
  readonly holders: readonly WatchHolderObservation[];
  readonly vacancies: readonly WatchVacancyObservation[];
  readonly officeProof: WatchProof;
  readonly officeRoutes: OrderedRoutes;
}): {
  readonly namedSlots: readonly NamedSlot[];
  readonly vacantSlots: readonly VacantSlot[];
  readonly unresolvedPool: UnresolvedPool | null;
  readonly seatStates: readonly string[];
  readonly heldObservations: readonly HeldObservation[];
} {
  const held: HeldObservation[] = [];
  // A future winner (`since > today`) can overlap an incumbent with 0 extra occupied slots;
  // only holders whose service has already begun (`since === null || since <= today`) and has
  // not ended (`isCurrentHolder`) occupy current named slots.
  const activeHolders = input.holders.filter(
    (holder) =>
      isCurrentHolder({ until: holder.until ?? null }, input.today) &&
      (holder.since === undefined || holder.since === null || holder.since <= input.today),
  );

  // Never create an elected numeric seat from a size placeholder or unknown-capacity office.
  if (input.capacityMode !== 'sized' || input.sizedSlots === null) {
    const blockReason: HeldObservationReason =
      input.capacityMode === 'placeholder'
        ? 'placeholder_assignment_blocked'
        : 'unknown_capacity_hold';
    for (const holder of activeHolders) {
      held.push({
        observation_kind: 'holder',
        reason: blockReason,
        person_key: holder.person_key,
        seat_id: holder.seat_id ?? null,
        vacant_since: null,
        proof: normalizeWatchProof(holder.proof),
        detail:
          input.capacityMode === 'placeholder'
            ? 'placeholder office cannot hold an elected numeric seat'
            : 'unknown-capacity office retains unresolved pool without numeric slot assignment',
      });
    }
    for (const vacancy of input.vacancies) {
      held.push({
        observation_kind: 'vacancy',
        reason: blockReason,
        person_key: null,
        seat_id: vacancy.seat_id ?? null,
        vacant_since:
          vacancy.vacant_since && IsoDateSchema.safeParse(vacancy.vacant_since).success
            ? vacancy.vacant_since
            : null,
        proof: normalizeWatchProof(vacancy.proof),
        detail:
          input.capacityMode === 'placeholder'
            ? 'placeholder office cannot hold a numeric vacancy slot'
            : 'unknown-capacity office retains unresolved pool without numeric vacancy slot',
      });
    }
    const poolReason =
      input.capacityMode === 'placeholder' ? 'size_placeholder' : 'seat_count_unknown';
    return {
      namedSlots: [],
      vacantSlots: [],
      unresolvedPool: {
        kind: 'unresolved_capacity',
        marker: 'U*?',
        count: null,
        capacity_known: false,
        placeholder: input.capacityMode === 'placeholder',
        proof: input.officeProof,
        field_policy_ids: [...OFFICE_WATCH_FIELDS],
        routes: input.officeRoutes,
        reasons: [poolReason],
      },
      seatStates: ['U*?'],
      heldObservations: held,
    };
  }

  const capacity = input.sizedSlots;

  // Review selection scope (not confirmed elected / party / partial-election): hold incoming claims.
  if (input.selectionScope === 'review') {
    for (const holder of activeHolders) {
      held.push({
        observation_kind: 'holder',
        reason: 'review_selection_scope',
        person_key: holder.person_key,
        seat_id: holder.seat_id ?? null,
        vacant_since: null,
        proof: normalizeWatchProof(holder.proof),
        detail: 'office selection scope is under review before slot assignment',
      });
    }
    for (const vacancy of input.vacancies) {
      held.push({
        observation_kind: 'vacancy',
        reason: 'review_selection_scope',
        person_key: null,
        seat_id: vacancy.seat_id ?? null,
        vacant_since:
          vacancy.vacant_since && IsoDateSchema.safeParse(vacancy.vacant_since).success
            ? vacancy.vacant_since
            : null,
        proof: normalizeWatchProof(vacancy.proof),
        detail: 'office selection scope is under review before vacancy assignment',
      });
    }
    return {
      namedSlots: [],
      vacantSlots: [],
      unresolvedPool: {
        kind: 'unresolved_multiplicity',
        marker: `U*${String(capacity)}`,
        count: capacity,
        capacity_known: true,
        placeholder: false,
        proof: input.officeProof,
        field_policy_ids: [...OFFICE_WATCH_FIELDS],
        routes: input.officeRoutes,
        reasons: ['selection_scope_review'],
      },
      seatStates: [`U*${String(capacity)}`],
      heldObservations: held,
    };
  }

  // Deduplicate active holders by normalized person_key so one person never occupies two slots.
  const dedupedHolders: WatchHolderObservation[] = [];
  const seenPersons = new Set<string>();
  const sortedHolders = [...activeHolders].sort(
    (a, b) => byteOrder(a.seat_id ?? '', b.seat_id ?? '') || byteOrder(a.person_key, b.person_key),
  );
  for (const holder of sortedHolders) {
    const normPerson = holder.person_key.trim().toLowerCase();
    if (seenPersons.has(normPerson)) {
      held.push({
        observation_kind: 'holder',
        reason: 'duplicate_person',
        person_key: holder.person_key,
        seat_id: holder.seat_id ?? null,
        vacant_since: null,
        proof: normalizeWatchProof(holder.proof),
        detail: 'duplicate holder observation for the same person',
      });
      continue;
    }
    seenPersons.add(normPerson);
    dedupedHolders.push(holder);
  }

  // Only explicitly dated vacancies become V@YYYY-MM-DD; undated claims stay held.
  const datedVacancies: (WatchVacancyObservation & { readonly vacant_since: string })[] = [];
  const sortedVacancies = [...input.vacancies].sort(
    (a, b) =>
      byteOrder(a.seat_id ?? '', b.seat_id ?? '') ||
      byteOrder(a.vacant_since ?? '', b.vacant_since ?? ''),
  );
  for (const vacancy of sortedVacancies) {
    if (
      vacancy.vacant_since !== undefined &&
      vacancy.vacant_since !== null &&
      IsoDateSchema.safeParse(vacancy.vacant_since).success &&
      isValidPartialIsoDate(vacancy.vacant_since)
    ) {
      datedVacancies.push({ ...vacancy, vacant_since: vacancy.vacant_since });
    } else {
      held.push({
        observation_kind: 'vacancy',
        reason: 'undated_vacancy_claim',
        person_key: null,
        seat_id: vacancy.seat_id ?? null,
        vacant_since: null,
        proof: normalizeWatchProof(vacancy.proof),
        detail: 'vacancy claim without an explicit ISO date cannot mark a V@day slot',
      });
    }
  }

  // Detect conflicting claims targeting the exact same statutory seat_id.
  const claimsBySeatId = new Map<string, number>();
  for (const holder of dedupedHolders) {
    if (holder.seat_id) {
      claimsBySeatId.set(holder.seat_id, (claimsBySeatId.get(holder.seat_id) ?? 0) + 1);
    }
  }
  for (const vacancy of datedVacancies) {
    if (vacancy.seat_id) {
      claimsBySeatId.set(vacancy.seat_id, (claimsBySeatId.get(vacancy.seat_id) ?? 0) + 1);
    }
  }
  const conflictedSeatIds = new Set<string>(
    [...claimsBySeatId.entries()].filter(([, count]) => count > 1).map(([seatId]) => seatId),
  );

  const nonConflictingHolders: WatchHolderObservation[] = [];
  for (const holder of dedupedHolders) {
    if (holder.seat_id && conflictedSeatIds.has(holder.seat_id)) {
      held.push({
        observation_kind: 'holder',
        reason: 'seat_conflict',
        person_key: holder.person_key,
        seat_id: holder.seat_id,
        vacant_since: null,
        proof: normalizeWatchProof(holder.proof),
        detail: `conflicting observations target statutory seat ${holder.seat_id}`,
      });
    } else {
      nonConflictingHolders.push(holder);
    }
  }

  const nonConflictingVacancies: (WatchVacancyObservation & { readonly vacant_since: string })[] =
    [];
  for (const vacancy of datedVacancies) {
    if (vacancy.seat_id && conflictedSeatIds.has(vacancy.seat_id)) {
      held.push({
        observation_kind: 'vacancy',
        reason: 'seat_conflict',
        person_key: null,
        seat_id: vacancy.seat_id,
        vacant_since: vacancy.vacant_since,
        proof: normalizeWatchProof(vacancy.proof),
        detail: `conflicting observations target statutory seat ${vacancy.seat_id}`,
      });
    } else {
      nonConflictingVacancies.push(vacancy);
    }
  }

  // Overflow guard: never assign positions by list order when claims exceed known capacity.
  if (nonConflictingHolders.length + nonConflictingVacancies.length > capacity) {
    for (const holder of nonConflictingHolders) {
      held.push({
        observation_kind: 'holder',
        reason: 'capacity_overflow',
        person_key: holder.person_key,
        seat_id: holder.seat_id ?? null,
        vacant_since: null,
        proof: normalizeWatchProof(holder.proof),
        detail: `holder and vacancy count exceeds known capacity (${String(capacity)}); lot held`,
      });
    }
    for (const vacancy of nonConflictingVacancies) {
      held.push({
        observation_kind: 'vacancy',
        reason: 'capacity_overflow',
        person_key: null,
        seat_id: vacancy.seat_id ?? null,
        vacant_since: vacancy.vacant_since,
        proof: normalizeWatchProof(vacancy.proof),
        detail: `holder and vacancy count exceeds known capacity (${String(capacity)}); lot held`,
      });
    }
    return {
      namedSlots: [],
      vacantSlots: [],
      unresolvedPool: {
        kind: 'unresolved_multiplicity',
        marker: `U*${String(capacity)}`,
        count: capacity,
        capacity_known: true,
        placeholder: false,
        proof: input.officeProof,
        field_policy_ids: [...OFFICE_WATCH_FIELDS],
        routes: input.officeRoutes,
        reasons: ['capacity_overflow_held'],
      },
      seatStates: [`U*${String(capacity)}`],
      heldObservations: held,
    };
  }

  const namedSlots: NamedSlot[] = nonConflictingHolders.map((holder) => {
    const slotRoutes =
      holder.routes !== undefined && holder.routes.length > 0
        ? selectOrderedRoutes(holder.routes)
        : input.officeRoutes;
    return {
      kind: 'named',
      marker: 'H',
      person_key: holder.person_key,
      seat_id: holder.seat_id ?? null,
      membership_scope:
        holder.membership_scope ??
        (holder.seat_id !== undefined && holder.seat_id !== null ? 'division' : 'body_pool'),
      since:
        holder.since !== undefined &&
        holder.since !== null &&
        IsoDateSchema.safeParse(holder.since).success
          ? holder.since
          : null,
      term_end:
        holder.term_end !== undefined &&
        holder.term_end !== null &&
        PartialIsoDateSchema.safeParse(holder.term_end).success
          ? holder.term_end
          : null,
      term_ended_on:
        holder.term_ended_on !== undefined &&
        holder.term_ended_on !== null &&
        IsoDateSchema.safeParse(holder.term_ended_on).success
          ? holder.term_ended_on
          : null,
      proof: normalizeWatchProof(holder.proof),
      field_policy_ids: [...OFFICE_WATCH_FIELDS],
      routes: slotRoutes,
    };
  });

  const vacantSlots: VacantSlot[] = nonConflictingVacancies.map((vacancy) => {
    const slotRoutes =
      vacancy.routes !== undefined && vacancy.routes.length > 0
        ? selectOrderedRoutes(vacancy.routes)
        : input.officeRoutes;
    return {
      kind: 'vacant',
      marker: `V@${vacancy.vacant_since}`,
      vacant_since: vacancy.vacant_since,
      seat_id: vacancy.seat_id ?? null,
      authority: vacancy.authority?.trim() ? vacancy.authority.trim() : null,
      proof: normalizeWatchProof(vacancy.proof),
      field_policy_ids: [...OFFICE_WATCH_FIELDS],
      routes: slotRoutes,
    };
  });

  const remaining = capacity - namedSlots.length - vacantSlots.length;
  const unresolvedPool: UnresolvedPool | null =
    remaining > 0
      ? {
          kind: 'unresolved_multiplicity',
          marker: `U*${String(remaining)}`,
          count: remaining,
          capacity_known: true,
          placeholder: false,
          proof: input.officeProof,
          field_policy_ids: [...OFFICE_WATCH_FIELDS],
          routes: input.officeRoutes,
          reasons: [
            ...(conflictedSeatIds.size > 0 ? ['seat_conflict_held'] : []),
            ...(namedSlots.length === 0 && vacantSlots.length === 0
              ? ['no_verified_membership']
              : ['partial_membership_verified']),
          ],
        }
      : null;

  const seatStates: string[] = [
    ...namedSlots.map((slot) => slot.marker),
    ...vacantSlots.map((slot) => slot.marker),
    ...(unresolvedPool === null ? [] : [unresolvedPool.marker]),
  ];

  return {
    namedSlots,
    vacantSlots,
    unresolvedPool,
    seatStates,
    heldObservations: held,
  };
}

function proofObservationDayForSort(proof: WatchProof): string {
  const ts = proof.timestamps;
  const days = [ts.printed_on, ts.certified_on, ts.page_observed_at, ts.seen_at]
    .map((value) => (value && value.length >= 10 ? value.slice(0, 10) : null))
    .filter((day): day is string => day !== null && IsoDateSchema.safeParse(day).success);
  if (days.length === 0) return '';
  days.sort(byteOrder);
  return days.at(-1) ?? '';
}

function selectHolderProofFromSlots(
  namedSlots: readonly NamedSlot[],
  vacantSlots: readonly VacantSlot[],
): WatchProof | null {
  if (namedSlots.length > 0) {
    // Pick the slot with the earliest observation clock so a fresh member never masks a stale one.
    const sorted = [...namedSlots].sort(
      (a, b) =>
        byteOrder(proofObservationDayForSort(a.proof), proofObservationDayForSort(b.proof)) ||
        byteOrder(a.person_key, b.person_key),
    );
    return sorted[0]?.proof ?? null;
  }
  if (vacantSlots.length > 0) {
    const sorted = [...vacantSlots].sort(
      (a, b) =>
        byteOrder(proofObservationDayForSort(a.proof), proofObservationDayForSort(b.proof)) ||
        byteOrder(a.vacant_since, b.vacant_since),
    );
    return sorted[0]?.proof ?? null;
  }
  return null;
}

function buildFieldWatches(input: {
  readonly state: string;
  readonly silenceDays: number;
  readonly expectedEventOverdue: boolean;
  readonly officeProof: WatchProof;
  readonly officeRoutes: OrderedRoutes;
  readonly namedSlots: readonly NamedSlot[];
  readonly vacantSlots: readonly VacantSlot[];
  readonly previousWatches: readonly FieldWatch[] | undefined;
  readonly fieldProofs:
    Readonly<Partial<Record<OfficeWatchFieldName, WatchProofInput>>> | undefined;
  readonly blockedFields: Readonly<Partial<Record<OfficeWatchFieldName, string>>> | undefined;
  readonly inapplicableFields: Readonly<Partial<Record<OfficeWatchFieldName, string>>> | undefined;
}): readonly FieldWatch[] {
  const previousByField = new Map<OfficeWatchFieldName, FieldWatch>(
    (input.previousWatches ?? []).map((watch) => [watch.field, watch]),
  );
  const slotDerivedHolderProof = selectHolderProofFromSlots(input.namedSlots, input.vacantSlots);
  return OFFICE_WATCH_FIELD_POLICIES.map((policy) => {
    const prevWatch = previousByField.get(policy.field) ?? null;
    const incomingRaw = input.fieldProofs?.[policy.field];
    // Never fall back `holder` to structural `officeProof` (e.g. `field_meta.seats`), and never
    // let `holder` evidence renew `office_exists`. Each field uses only its own domain proof.
    const incomingProof =
      incomingRaw !== undefined
        ? normalizeWatchProof(incomingRaw)
        : policy.field === 'office_exists'
          ? input.officeProof
          : policy.field === 'holder'
            ? slotDerivedHolderProof
            : null;
    const mergedProof = mergeWatchProof(prevWatch?.proof ?? null, incomingProof);
    const excludedCampaignMoney = policy.field === 'campaign_money' && input.state === 'NC';
    const inapplicableReason = input.inapplicableFields?.[policy.field]?.trim() || null;
    const blockedReason = input.blockedFields?.[policy.field]?.trim() || null;
    const status: FieldWatch['status'] = excludedCampaignMoney
      ? 'excluded'
      : inapplicableReason !== null
        ? 'not_applicable'
        : blockedReason !== null
          ? 'temporarily_blocked'
          : 'active';
    const exclusionReason = excludedCampaignMoney
      ? 'North Carolina state campaign finance data excluded under statutory reuse restriction'
      : (inapplicableReason ?? blockedReason ?? null);
    const effectiveDays = effectiveFieldReviewDays(
      policy.review_days,
      input.silenceDays,
      input.expectedEventOverdue,
    );
    return FieldWatchSchema.parse({
      field: policy.field,
      reader: policy.reader,
      status,
      exclusion_reason: exclusionReason,
      exclusion_proof_url: null,
      review_days: policy.review_days,
      effective_review_days: effectiveDays,
      overdue_override: input.expectedEventOverdue,
      proof: mergedProof,
      routes: input.officeRoutes,
    });
  });
}

function deduplicateRedirects(redirects: readonly SlugRedirect[]): readonly SlugRedirect[] {
  const seen = new Set<string>();
  const out: SlugRedirect[] = [];
  for (const redirect of redirects) {
    const key = `${redirect.from_slug ?? ''}|${redirect.from_identity}|${redirect.from_watch_key ?? ''}|${redirect.reason}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(redirect);
  }
  return out.sort(
    (a, b) =>
      byteOrder(a.from_identity, b.from_identity) ||
      byteOrder(a.from_slug ?? '', b.from_slug ?? ''),
  );
}

function makeMigrationId(
  kind: UnresolvedMigrationKind,
  fromKeys: readonly string[],
  toKeys: readonly string[],
): string {
  const fromPart = [...fromKeys].sort(byteOrder).join(',');
  const toPart = [...toKeys].sort(byteOrder).join(',');
  return `${kind}:${fromPart}->${toPart}`.slice(0, 200);
}

type ValidatedCurrentOffice = {
  readonly input: OfficeWatchOfficeInput;
  readonly identity: OfficeWatchIdentity;
  readonly watchKey: string;
  readonly legacyIdentity: string;
  readonly slug: string | null;
};

/**
 * Upserts durable office watch refresh records for all offices from the current edition and
 * previous watch state:
 * - Retains every active office, including already-filled seats and offices without a scheduled
 *   election date.
 * - Preserves slug lookup and redirects while keying by durable identity.
 * - Balances sized slots (H, V@day, U*n) and keeps unknown-size / placeholder offices in `U*?`
 *   with zero numeric elected seats.
 * - Detects splits, mergers, changed divisions, map vintage changes, missing identifiers, and
 *   unexplained disappearances, emitting explicit `rebind_required` migrations while retaining
 *   historical observations under old boundaries.
 * - Idempotent across repeated replays with zero duplicate keys.
 */
export function upsertOfficeWatch(input: UpsertOfficeWatchInput): UpsertOfficeWatchResult {
  const now = IsoInstantSchema.parse(input.now);
  const today = IsoDateSchema.parse(input.today);
  const editionVersion = input.editionVersion?.trim() ? input.editionVersion.trim() : null;
  const resolvedMigrations = input.resolvedMigrationIds ?? new Set<string>();

  const holdersByLookup = indexByLookup(input.holders);
  const vacanciesByLookup = indexByLookup(input.vacancies);
  const electionsByLookup = indexByLookup(input.elections);
  const pendingByLookup = indexByLookup(input.pendingWinners);
  const noFilingByLookup = indexByLookup(input.noFilingCertificates);
  const appointmentsByLookup = indexByLookup(input.appointments);
  const dissolutionsByLookup = indexByLookup(input.dissolutionOrders);

  const migrationsById = new Map<string, UnresolvedMigration>();
  for (const prevMigration of input.previousMigrations ?? []) {
    if (resolvedMigrations.has(prevMigration.migration_id)) continue;
    migrationsById.set(prevMigration.migration_id, UnresolvedMigrationSchema.parse(prevMigration));
  }

  const recordMigration = (migration: UnresolvedMigration): string => {
    const parsed = UnresolvedMigrationSchema.parse(migration);
    if (!migrationsById.has(parsed.migration_id)) {
      migrationsById.set(parsed.migration_id, parsed);
    }
    return parsed.migration_id;
  };

  // Validate current edition office identities and collapse duplicate durable keys deterministically.
  const currentByKey = new Map<string, ValidatedCurrentOffice>();
  const duplicateCollisionKeys = new Map<string, string>();
  const sortedInputs = [...input.offices].sort(
    (a, b) =>
      byteOrder(a.state ?? '', b.state ?? '') ||
      byteOrder(a.jurisdiction_key ?? '', b.jurisdiction_key ?? '') ||
      byteOrder(
        a.template_key ?? a.office_type_id ?? '',
        b.template_key ?? b.office_type_id ?? '',
      ) ||
      byteOrder(a.district_key ?? '', b.district_key ?? '') ||
      byteOrder(a.slug ?? '', b.slug ?? ''),
  );

  for (let index = 0; index < sortedInputs.length; index += 1) {
    const officeInput = sortedInputs[index];
    if (officeInput === undefined) continue;
    const parsed = parseValidatedIdentity(officeInput);
    if (!parsed.ok) {
      const refSlug = officeInput.slug?.trim() || null;
      const missingId = makeMigrationId(
        'missing_identifier',
        [],
        [refSlug ?? `row-${String(index)}:${parsed.missingFields.join('+')}`],
      );
      recordMigration({
        migration_id: missingId,
        kind: 'missing_identifier',
        rebind_required: true,
        state: parsed.state,
        from_watch_keys: [],
        to_watch_keys: [],
        from_slugs: [],
        to_slugs: refSlug === null ? [] : [refSlug],
        historical_observations_retained: true,
        detail: `office input missing required identifier fields: ${parsed.missingFields.join(', ')}`,
        detected_at: now,
      });
      continue;
    }

    const existing = currentByKey.get(parsed.watchKey);
    if (existing !== undefined) {
      const collisionId = recordMigration({
        migration_id: makeMigrationId(
          'duplicate_input_collision',
          [parsed.watchKey],
          [parsed.watchKey],
        ),
        kind: 'duplicate_input_collision',
        rebind_required: true,
        state: parsed.identity.state,
        from_watch_keys: [parsed.watchKey],
        to_watch_keys: [parsed.watchKey],
        from_slugs: existing.slug === null ? [] : [existing.slug],
        to_slugs: parsed.slug === null ? [] : [parsed.slug],
        historical_observations_retained: true,
        detail: `duplicate current edition rows share durable watch key ${parsed.watchKey}`,
        detected_at: now,
      });
      duplicateCollisionKeys.set(parsed.watchKey, collisionId);
      continue;
    }

    currentByKey.set(parsed.watchKey, {
      input: officeInput,
      identity: parsed.identity,
      watchKey: parsed.watchKey,
      legacyIdentity: parsed.legacyIdentity,
      slug: parsed.slug,
    });
  }

  // Partition previous records into active and already-archived.
  const prevActiveByKey = new Map<string, OfficeWatchRecord>();
  const prevArchivedByKey = new Map<string, OfficeWatchRecord>();
  for (const prev of input.previousRecords ?? []) {
    if (prev.lifecycle === 'active') {
      prevActiveByKey.set(prev.watch_key, prev);
    } else {
      prevArchivedByKey.set(prev.watch_key, prev);
    }
  }

  // Phase 1: exact durable watch_key matches.
  const matchedPrevForCurr = new Map<string, OfficeWatchRecord>();
  const matchedPrevKeys = new Set<string>();
  const pendingMigrationIdsForCurr = new Map<string, Set<string>>();
  const extraRedirectsForCurr = new Map<string, SlugRedirect[]>();
  const addCurrMigration = (watchKey: string, migrationId: string): void => {
    const set = pendingMigrationIdsForCurr.get(watchKey) ?? new Set<string>();
    set.add(migrationId);
    pendingMigrationIdsForCurr.set(watchKey, set);
  };
  const addCurrRedirect = (watchKey: string, redirect: SlugRedirect): void => {
    const list = extraRedirectsForCurr.get(watchKey) ?? [];
    list.push(redirect);
    extraRedirectsForCurr.set(watchKey, list);
  };

  for (const [watchKey, collisionId] of duplicateCollisionKeys) {
    addCurrMigration(watchKey, collisionId);
  }

  for (const [watchKey, curr] of currentByKey) {
    const prev = prevActiveByKey.get(watchKey);
    if (prev !== undefined) {
      matchedPrevForCurr.set(watchKey, prev);
      matchedPrevKeys.add(prev.watch_key);
      if (prev.slug !== null && curr.slug !== null && prev.slug !== curr.slug) {
        addCurrRedirect(watchKey, {
          from_slug: prev.slug,
          from_identity: prev.legacy_identity,
          from_watch_key: prev.watch_key,
          recorded_at: now,
          reason: 'slug_rename',
        });
      }
    }
  }

  // Phase 2: reconcile unmatched previous active offices against newly appearing current offices.
  const unmatchedPrev = [...prevActiveByKey.values()]
    .filter((prev) => !matchedPrevKeys.has(prev.watch_key))
    .sort((a, b) => byteOrder(a.watch_key, b.watch_key));
  const unmatchedCurr = [...currentByKey.values()]
    .filter((curr) => !matchedPrevForCurr.has(curr.watchKey))
    .sort((a, b) => byteOrder(a.watchKey, b.watchKey));

  const resolvedPrevKeys = new Set<string>();
  const resolvedCurrKeys = new Set<string>();
  const archivedFromThisRun = new Map<string, OfficeWatchRecord>();

  // Step 2a: explicit `slug_from` claims pointing to an unmatched previous active record.
  const prevByLegacy = new Map<string, OfficeWatchRecord[]>();
  for (const prev of unmatchedPrev) {
    const list = prevByLegacy.get(prev.legacy_identity) ?? [];
    list.push(prev);
    prevByLegacy.set(prev.legacy_identity, list);
  }

  const currBySlugFrom = new Map<string, ValidatedCurrentOffice[]>();
  for (const curr of unmatchedCurr) {
    const slugFrom = curr.input.slug_from?.trim();
    if (!slugFrom) continue;
    const list = currBySlugFrom.get(slugFrom) ?? [];
    list.push(curr);
    currBySlugFrom.set(slugFrom, list);
  }

  for (const [fromLegacy, claimants] of [...currBySlugFrom.entries()].sort(([a], [b]) =>
    byteOrder(a, b),
  )) {
    const targets = prevByLegacy.get(fromLegacy) ?? [];
    if (targets.length === 0) {
      // Carryover redirect from a historical slug registry even when no prior watch record exists.
      if (claimants.length === 1) {
        const only = claimants[0];
        if (only !== undefined) {
          const registrySlug = input.previousSlugRegistry?.get(fromLegacy) ?? null;
          addCurrRedirect(only.watchKey, {
            from_slug: registrySlug,
            from_identity: fromLegacy,
            from_watch_key: null,
            recorded_at: now,
            reason: 'registry_carryover',
          });
        }
      }
      continue;
    }

    if (targets.length === 1 && claimants.length > 1) {
      // Multiple new offices claim one prior identity via slug_from -> explicit split.
      const prev = targets[0];
      if (prev === undefined) continue;
      const toKeys = claimants.map((c) => c.watchKey).sort(byteOrder);
      const migrationId = recordMigration({
        migration_id: makeMigrationId('split', [prev.watch_key], toKeys),
        kind: 'split',
        rebind_required: true,
        state: prev.identity.state,
        from_watch_keys: [prev.watch_key],
        to_watch_keys: toKeys,
        from_slugs: prev.slug === null ? [] : [prev.slug],
        to_slugs: claimants.flatMap((c) => (c.slug === null ? [] : [c.slug])).sort(byteOrder),
        historical_observations_retained: true,
        detail: `retired office ${prev.watch_key} split across ${String(claimants.length)} replacement offices`,
        detected_at: now,
      });
      resolvedPrevKeys.add(prev.watch_key);
      archivedFromThisRun.set(prev.watch_key, archiveForRebind(prev, migrationId, now));
      for (const curr of claimants) {
        resolvedCurrKeys.add(curr.watchKey);
        addCurrMigration(curr.watchKey, migrationId);
      }
      continue;
    }

    if (targets.length === 1 && claimants.length === 1) {
      const prev = targets[0];
      const curr = claimants[0];
      if (prev === undefined || curr === undefined) continue;
      const sameUnit =
        prev.identity.state === curr.identity.state &&
        prev.identity.jurisdiction_key === curr.identity.jurisdiction_key;
      const sameMapVintage = prev.identity.map_vintage === curr.identity.map_vintage;
      const sameTermGroup = prev.identity.term_group === curr.identity.term_group;
      const sameLandSlot =
        sameUnit &&
        canonicalDivisionSlot(prev.identity.jurisdiction_key, prev.identity.district_key) ===
          canonicalDivisionSlot(curr.identity.jurisdiction_key, curr.identity.district_key);

      if (sameUnit && sameLandSlot && sameMapVintage && sameTermGroup) {
        // Clean 1-to-1 replacement on the same land slot (e.g. placeholder graduation or rename).
        matchedPrevForCurr.set(curr.watchKey, prev);
        resolvedPrevKeys.add(prev.watch_key);
        resolvedCurrKeys.add(curr.watchKey);
        addCurrRedirect(curr.watchKey, {
          from_slug: prev.slug,
          from_identity: prev.legacy_identity,
          from_watch_key: prev.watch_key,
          recorded_at: now,
          reason: 'slug_transfer',
        });
      } else {
        const kind: UnresolvedMigrationKind = !sameMapVintage
          ? 'map_vintage_changed'
          : 'changed_division';
        const migrationId = recordMigration({
          migration_id: makeMigrationId(kind, [prev.watch_key], [curr.watchKey]),
          kind,
          rebind_required: true,
          state: curr.identity.state,
          from_watch_keys: [prev.watch_key],
          to_watch_keys: [curr.watchKey],
          from_slugs: prev.slug === null ? [] : [prev.slug],
          to_slugs: curr.slug === null ? [] : [curr.slug],
          historical_observations_retained: true,
          detail:
            kind === 'map_vintage_changed'
              ? `map vintage changed from ${prev.identity.map_vintage ?? 'none'} to ${curr.identity.map_vintage ?? 'none'}`
              : `division or term group changed from ${prev.identity.district_key} to ${curr.identity.district_key}`,
          detected_at: now,
        });
        resolvedPrevKeys.add(prev.watch_key);
        resolvedCurrKeys.add(curr.watchKey);
        archivedFromThisRun.set(prev.watch_key, archiveForRebind(prev, migrationId, now));
        addCurrMigration(curr.watchKey, migrationId);
      }
    }
  }

  // Step 2b: group remaining unmatched previous & current offices by (state, jurisdiction_key, office_type_id)
  // to detect splits, mergers, changed divisions, and map vintage changes.
  const unitTypeKey = (id: OfficeWatchIdentity): string =>
    `${id.state}|${id.jurisdiction_key}|${id.office_type_id}`;

  const remPrevByGroup = new Map<string, OfficeWatchRecord[]>();
  for (const prev of unmatchedPrev) {
    if (resolvedPrevKeys.has(prev.watch_key)) continue;
    const key = unitTypeKey(prev.identity);
    const list = remPrevByGroup.get(key) ?? [];
    list.push(prev);
    remPrevByGroup.set(key, list);
  }

  const remCurrByGroup = new Map<string, ValidatedCurrentOffice[]>();
  for (const curr of unmatchedCurr) {
    if (resolvedCurrKeys.has(curr.watchKey)) continue;
    const key = unitTypeKey(curr.identity);
    const list = remCurrByGroup.get(key) ?? [];
    list.push(curr);
    remCurrByGroup.set(key, list);
  }

  const allGroups = [...new Set([...remPrevByGroup.keys(), ...remCurrByGroup.keys()])].sort(
    byteOrder,
  );
  for (const groupKey of allGroups) {
    const prevGroup = remPrevByGroup.get(groupKey) ?? [];
    const currGroup = remCurrByGroup.get(groupKey) ?? [];
    if (prevGroup.length === 0 || currGroup.length === 0) continue;

    if (prevGroup.length === 1 && currGroup.length === 1) {
      const prev = prevGroup[0];
      const curr = currGroup[0];
      if (prev === undefined || curr === undefined) continue;
      const sameMapVintage = prev.identity.map_vintage === curr.identity.map_vintage;
      const sameTermGroup = prev.identity.term_group === curr.identity.term_group;
      const sameLandSlot =
        canonicalDivisionSlot(prev.identity.jurisdiction_key, prev.identity.district_key) ===
        canonicalDivisionSlot(curr.identity.jurisdiction_key, curr.identity.district_key);

      if (
        prev.capacity_mode === 'placeholder' &&
        curr.input.placeholder !== true &&
        sameLandSlot &&
        sameMapVintage &&
        sameTermGroup &&
        prev.slug !== null &&
        prev.slug === curr.slug
      ) {
        matchedPrevForCurr.set(curr.watchKey, prev);
        resolvedPrevKeys.add(prev.watch_key);
        resolvedCurrKeys.add(curr.watchKey);
        addCurrRedirect(curr.watchKey, {
          from_slug: prev.slug,
          from_identity: prev.legacy_identity,
          from_watch_key: prev.watch_key,
          recorded_at: now,
          reason: 'slug_transfer',
        });
        continue;
      }

      const kind: UnresolvedMigrationKind = !sameMapVintage
        ? 'map_vintage_changed'
        : 'changed_division';
      const migrationId = recordMigration({
        migration_id: makeMigrationId(kind, [prev.watch_key], [curr.watchKey]),
        kind,
        rebind_required: true,
        state: curr.identity.state,
        from_watch_keys: [prev.watch_key],
        to_watch_keys: [curr.watchKey],
        from_slugs: prev.slug === null ? [] : [prev.slug],
        to_slugs: curr.slug === null ? [] : [curr.slug],
        historical_observations_retained: true,
        detail:
          kind === 'map_vintage_changed'
            ? `map vintage changed on ${groupKey} (${prev.identity.map_vintage ?? 'none'} -> ${curr.identity.map_vintage ?? 'none'})`
            : `division or role changed on ${groupKey} (${prev.identity.district_key} -> ${curr.identity.district_key})`,
        detected_at: now,
      });
      resolvedPrevKeys.add(prev.watch_key);
      resolvedCurrKeys.add(curr.watchKey);
      archivedFromThisRun.set(prev.watch_key, archiveForRebind(prev, migrationId, now));
      addCurrMigration(curr.watchKey, migrationId);
      continue;
    }

    const kind: UnresolvedMigrationKind =
      prevGroup.length < currGroup.length
        ? 'split'
        : prevGroup.length > currGroup.length
          ? 'merger'
          : 'changed_division';
    const fromKeys = prevGroup.map((p) => p.watch_key).sort(byteOrder);
    const toKeys = currGroup.map((c) => c.watchKey).sort(byteOrder);
    const migrationId = recordMigration({
      migration_id: makeMigrationId(kind, fromKeys, toKeys),
      kind,
      rebind_required: true,
      state: currGroup[0]?.identity.state ?? prevGroup[0]?.identity.state ?? null,
      from_watch_keys: fromKeys,
      to_watch_keys: toKeys,
      from_slugs: prevGroup.flatMap((p) => (p.slug === null ? [] : [p.slug])).sort(byteOrder),
      to_slugs: currGroup.flatMap((c) => (c.slug === null ? [] : [c.slug])).sort(byteOrder),
      historical_observations_retained: true,
      detail: `${kind} detected on ${groupKey}: ${String(prevGroup.length)} previous office(s) -> ${String(currGroup.length)} current office(s)`,
      detected_at: now,
    });
    for (const prev of prevGroup) {
      resolvedPrevKeys.add(prev.watch_key);
      archivedFromThisRun.set(prev.watch_key, archiveForRebind(prev, migrationId, now));
    }
    for (const curr of currGroup) {
      resolvedCurrKeys.add(curr.watchKey);
      addCurrMigration(curr.watchKey, migrationId);
    }
  }

  // Step 2c: remaining previous active offices with no successor in the current edition.
  for (const prev of unmatchedPrev) {
    if (resolvedPrevKeys.has(prev.watch_key)) continue;
    const dissolutionMatches = lookupForOffice(dissolutionsByLookup, [
      prev.watch_key,
      prev.legacy_identity,
      prev.slug,
    ]);
    const order = dissolutionMatches[0];
    if (order !== undefined) {
      const parsedOrder = DissolutionOrderSchema.parse({
        status: order.status,
        order_date: order.order_date,
        effective_on: order.effective_on,
        authority: order.authority,
        source_url: order.source_url ?? null,
      });
      archivedFromThisRun.set(
        prev.watch_key,
        OfficeWatchRecordSchema.parse({
          ...prev,
          lifecycle: 'dissolved',
          rebind_required: false,
          watch_active: false,
          discovery_active: false,
          dissolution_order: parsedOrder,
          edition_version: editionVersion ?? prev.edition_version,
          updated_at: now,
        }),
      );
      continue;
    }

    const migrationId = recordMigration({
      migration_id: makeMigrationId('disappeared_without_order', [prev.watch_key], []),
      kind: 'disappeared_without_order',
      rebind_required: true,
      state: prev.identity.state,
      from_watch_keys: [prev.watch_key],
      to_watch_keys: [],
      from_slugs: prev.slug === null ? [] : [prev.slug],
      to_slugs: [],
      historical_observations_retained: true,
      detail: `office ${prev.watch_key} vanished from current edition without a dated dissolution order`,
      detected_at: now,
    });
    archivedFromThisRun.set(prev.watch_key, archiveForRebind(prev, migrationId, now));
  }

  // Phase 3: build active current edition watch records.
  const outputByKey = new Map<string, OfficeWatchRecord>();

  for (const [watchKey, curr] of [...currentByKey.entries()].sort(([a], [b]) => byteOrder(a, b))) {
    const prev = matchedPrevForCurr.get(watchKey) ?? null;
    const lookupKeys = [
      curr.watchKey,
      curr.legacyIdentity,
      curr.slug,
      prev?.watch_key,
      prev?.legacy_identity,
      prev?.slug,
    ];

    const capacity = determineCapacityMode(curr.input);
    const party = isPartyOffice(curr.identity.office_type_id, curr.input.jurisdiction_kind);
    const selectionScope: 'elected' | 'partial_election' | 'party' | 'review' =
      curr.input.selection_scope ??
      (party ? 'party' : curr.input.elected_in_part === true ? 'partial_election' : 'elected');
    const fallbackStrategy: 'individual' | 'board' | 'party' = party
      ? 'party'
      : capacity.sizedSlots === 1
        ? 'individual'
        : 'board';

    // Assemble ordered routes from explicit map, holder/vacancy evidence routes, body/contact leads, and previous routes.
    const routeCandidates: SourceRouteInput[] = [];
    if (input.routesByOffice !== undefined) {
      routeCandidates.push(...lookupForOffice(input.routesByOffice, lookupKeys));
    }
    const officeHolders = lookupForOffice(holdersByLookup, lookupKeys);
    const officeVacancies = lookupForOffice(vacanciesByLookup, lookupKeys);
    for (const holder of officeHolders) {
      if (holder.routes !== undefined) routeCandidates.push(...holder.routes);
    }
    for (const vacancy of officeVacancies) {
      if (vacancy.routes !== undefined) routeCandidates.push(...vacancy.routes);
    }
    if (curr.input.body_page_url && isValidRouteUrl(curr.input.body_page_url)) {
      routeCandidates.push({
        url: curr.input.body_page_url,
        scope: curr.identity.jurisdiction_key,
        kind: 'body_lead',
        recurrence: 'unproven',
      });
    }
    if (curr.input.contact_url && isValidRouteUrl(curr.input.contact_url)) {
      routeCandidates.push({
        url: curr.input.contact_url,
        scope: curr.identity.jurisdiction_key,
        kind: 'unit_lead',
        recurrence: 'unproven',
      });
    }
    if (prev !== null) {
      if (prev.routes.primary !== null) {
        routeCandidates.push({
          url: prev.routes.primary.url,
          scope: prev.routes.primary.scope,
          version: prev.routes.primary.version,
          reader: prev.routes.primary.reader,
          kind: prev.routes.primary.kind,
          recurrence: prev.routes.primary.recurrence,
          publisher: prev.routes.primary.publisher,
        });
      }
      if (prev.routes.secondary !== null) {
        routeCandidates.push({
          url: prev.routes.secondary.url,
          scope: prev.routes.secondary.scope,
          version: prev.routes.secondary.version,
          reader: prev.routes.secondary.reader,
          kind: prev.routes.secondary.kind,
          recurrence: prev.routes.secondary.recurrence,
          publisher: prev.routes.secondary.publisher,
        });
      }
    }
    const routes = selectOrderedRoutes(routeCandidates);

    const incomingOfficeProof = normalizeWatchProof(curr.input.proof);
    const officeProof = mergeWatchProof(prev?.proof ?? null, incomingOfficeProof);

    const partition = partitionSlots({
      capacityMode: capacity.mode,
      sizedSlots: capacity.sizedSlots,
      selectionScope,
      today,
      holders: officeHolders,
      vacancies: officeVacancies,
      officeProof,
      officeRoutes: routes,
    });

    // Separate election / contest schedule from occupant state.
    const officeElections = lookupForOffice(electionsByLookup, lookupKeys)
      .filter((election) => election.election_date >= today)
      .sort((a, b) => byteOrder(a.election_date, b.election_date) || byteOrder(a.kind, b.kind));
    const nextElection = officeElections[0] ?? null;
    const expectedOverdue = hasAnyKey(input.overdueKeys, lookupKeys);

    const pendingWinners: PendingWinner[] = lookupForOffice(pendingByLookup, lookupKeys)
      .map((winner) =>
        PendingWinnerSchema.parse({
          person_key: winner.person_key,
          result_key: winner.result_key,
          election_date: winner.election_date,
          takes_office_on: winner.takes_office_on,
          basis: winner.basis,
          proof: normalizeWatchProof(winner.proof),
        }),
      )
      .sort(
        (a, b) =>
          byteOrder(a.election_date, b.election_date) || byteOrder(a.person_key, b.person_key),
      );

    const noFilingCertificates: NoFilingCertificate[] = lookupForOffice(
      noFilingByLookup,
      lookupKeys,
    )
      .map((cert) =>
        NoFilingCertificateSchema.parse({
          contest_key: cert.contest_key,
          election_date: cert.election_date,
          certified_on: cert.certified_on,
          tracks_closed_on: cert.tracks_closed_on,
          source_url: cert.source_url ?? null,
        }),
      )
      .sort(
        (a, b) =>
          byteOrder(a.election_date, b.election_date) || byteOrder(a.contest_key, b.contest_key),
      );

    const appointments: AppointmentRecord[] = lookupForOffice(appointmentsByLookup, lookupKeys)
      .map((appt) =>
        AppointmentRecordSchema.parse({
          person_key: appt.person_key,
          naming_authority: appt.naming_authority,
          appointed_on: appt.appointed_on,
          effective_on: appt.effective_on,
          remainder_ends_on: appt.remainder_ends_on ?? null,
          proof: normalizeWatchProof(appt.proof),
        }),
      )
      .sort(
        (a, b) =>
          byteOrder(a.effective_on, b.effective_on) || byteOrder(a.person_key, b.person_key),
      );

    const inTransition = hasAnyKey(input.transitionKeys, lookupKeys);
    const hasVerifiedMembership =
      partition.namedSlots.length > 0 || partition.vacantSlots.length > 0;
    const signal: 'transition' | 'event' | 'discover' = inTransition
      ? 'transition'
      : hasVerifiedMembership
        ? 'event'
        : 'discover';
    const silenceDays = signal === 'transition' ? 1 : signal === 'event' ? 7 : 30;

    // Gather field-level proofs, temporary blocks, and applicability exclusions from lookup maps.
    let fieldProofs: Readonly<Partial<Record<OfficeWatchFieldName, WatchProofInput>>> | undefined;
    if (input.fieldProofsByOffice !== undefined) {
      for (const key of lookupKeys) {
        if (key === null || key === undefined || key === '') continue;
        const found = input.fieldProofsByOffice.get(key);
        if (found !== undefined) {
          fieldProofs = found;
          break;
        }
      }
    }
    let blockedFields: Readonly<Partial<Record<OfficeWatchFieldName, string>>> | undefined;
    if (input.blockedFieldsByOffice !== undefined) {
      for (const key of lookupKeys) {
        if (key === null || key === undefined || key === '') continue;
        const found = input.blockedFieldsByOffice.get(key);
        if (found !== undefined) {
          blockedFields = found;
          break;
        }
      }
    }
    let inapplicableFields: Readonly<Partial<Record<OfficeWatchFieldName, string>>> | undefined;
    if (input.inapplicableFieldsByOffice !== undefined) {
      for (const key of lookupKeys) {
        if (key === null || key === undefined || key === '') continue;
        const found = input.inapplicableFieldsByOffice.get(key);
        if (found !== undefined) {
          inapplicableFields = found;
          break;
        }
      }
    }

    const fieldWatches = buildFieldWatches({
      state: curr.identity.state,
      silenceDays,
      expectedEventOverdue: expectedOverdue,
      officeProof,
      officeRoutes: routes,
      namedSlots: partition.namedSlots,
      vacantSlots: partition.vacantSlots,
      previousWatches: prev?.field_watches,
      fieldProofs,
      blockedFields,
      inapplicableFields,
    });

    const pendingIds = new Set<string>();
    for (const id of prev?.pending_migration_ids ?? []) {
      if (!resolvedMigrations.has(id)) pendingIds.add(id);
    }
    for (const id of pendingMigrationIdsForCurr.get(watchKey) ?? []) {
      if (!resolvedMigrations.has(id)) pendingIds.add(id);
    }

    const combinedRedirects = deduplicateRedirects([
      ...(prev?.redirects ?? []),
      ...(extraRedirectsForCurr.get(watchKey) ?? []),
    ]);

    const record = OfficeWatchRecordSchema.parse({
      watch_key: curr.watchKey,
      identity: curr.identity,
      legacy_identity: curr.legacyIdentity,
      slug: curr.slug,
      missing_slug: curr.slug === null,
      redirects: combinedRedirects,
      lifecycle: 'active',
      rebind_required: pendingIds.size > 0,
      pending_migration_ids: [...pendingIds].sort(byteOrder),
      watch_active: true,
      discovery_active: true,
      capacity_mode: capacity.mode,
      sized_slots: capacity.sizedSlots,
      body_size: curr.input.body_size ?? null,
      selection_scope: selectionScope,
      party_gate: party,
      fallback_strategy: fallbackStrategy,
      signal,
      target_days: 1,
      silence_days: silenceDays,
      named_slots: partition.namedSlots,
      vacant_slots: partition.vacantSlots,
      unresolved_pool: partition.unresolvedPool,
      seat_states: partition.seatStates,
      held_observations: partition.heldObservations,
      election_schedule: {
        has_scheduled_date: nextElection !== null,
        next_election_date: nextElection?.election_date ?? null,
        next_election_kind: nextElection?.kind ?? null,
        expected_event_overdue: expectedOverdue,
        pending_winners: pendingWinners,
        no_filing_certificates: noFilingCertificates,
      },
      appointments,
      dissolution_order: null,
      routes,
      proof: officeProof,
      field_watches: fieldWatches,
      edition_version: editionVersion,
      updated_at: now,
    });

    outputByKey.set(record.watch_key, record);
  }

  // Phase 4: preserve archived historical records (both carried over and newly archived).
  for (const [watchKey, archived] of prevArchivedByKey) {
    if (outputByKey.has(watchKey) || archivedFromThisRun.has(watchKey)) continue;
    const remainingIds = archived.pending_migration_ids.filter((id) => !resolvedMigrations.has(id));
    outputByKey.set(
      watchKey,
      OfficeWatchRecordSchema.parse({
        ...archived,
        rebind_required: remainingIds.length > 0,
        pending_migration_ids: remainingIds,
      }),
    );
  }
  for (const [watchKey, archived] of archivedFromThisRun) {
    if (outputByKey.has(watchKey)) continue;
    outputByKey.set(watchKey, archived);
  }

  const records = [...outputByKey.values()].sort((a, b) => byteOrder(a.watch_key, b.watch_key));
  const unresolvedMigrations = [...migrationsById.values()].sort((a, b) =>
    byteOrder(a.migration_id, b.migration_id),
  );
  const slugLookup = buildSlugLookup(records);
  const summary = summarizeOfficeWatch(records, unresolvedMigrations);

  return {
    records,
    unresolvedMigrations,
    slugLookup,
    summary,
  };
}

function archiveForRebind(
  prev: OfficeWatchRecord,
  migrationId: string,
  now: string,
): OfficeWatchRecord {
  const pendingIds = [...new Set([...prev.pending_migration_ids, migrationId])].sort(byteOrder);
  return OfficeWatchRecordSchema.parse({
    ...prev,
    lifecycle: 'retired_rebind_required',
    rebind_required: true,
    pending_migration_ids: pendingIds,
    watch_active: false,
    discovery_active: false,
    updated_at: now,
  });
}

/**
 * Builds a deterministic slug -> `watch_key` lookup map covering active slugs first and historical
 * redirects second, never overwriting an active slug with a redirect and dropping ambiguous
 * redirect slugs that point to multiple active offices.
 */
export function buildSlugLookup(
  records: readonly OfficeWatchRecord[],
): ReadonlyMap<string, string> {
  const lookup = new Map<string, string>();
  const activeRecords = records.filter((record) => record.lifecycle === 'active');
  for (const record of activeRecords) {
    if (record.slug !== null && !lookup.has(record.slug)) {
      lookup.set(record.slug, record.watch_key);
    }
  }
  const redirectTargets = new Map<string, Set<string>>();
  for (const record of activeRecords) {
    for (const redirect of record.redirects) {
      if (redirect.from_slug === null || lookup.has(redirect.from_slug)) continue;
      const targets = redirectTargets.get(redirect.from_slug) ?? new Set<string>();
      targets.add(record.watch_key);
      redirectTargets.set(redirect.from_slug, targets);
    }
  }
  for (const [fromSlug, targets] of [...redirectTargets.entries()].sort(([a], [b]) =>
    byteOrder(a, b),
  )) {
    if (targets.size === 1) {
      const only = [...targets][0];
      if (only !== undefined) lookup.set(fromSlug, only);
    }
  }
  return lookup;
}

/** Summarizes inventory totals, slot balances, route coverage, and migration counts. */
export function summarizeOfficeWatch(
  records: readonly OfficeWatchRecord[],
  unresolvedMigrations: readonly UnresolvedMigration[],
): OfficeWatchSummary {
  const seenKeys = new Set<string>();
  let duplicateKeys = 0;
  let activeOffices = 0;
  let retiredRebindOffices = 0;
  let dissolvedOffices = 0;
  let missingSlugOffices = 0;
  let sizedOffices = 0;
  let unknownSizeOffices = 0;
  let placeholderOffices = 0;
  let filledActiveOffices = 0;
  let unscheduledActiveOffices = 0;
  let totalSizedSlots = 0;
  let totalNamedSlots = 0;
  let totalVacantSlots = 0;
  let totalUnresolvedSlots = 0;
  let assignedPlaceholders = 0;
  let sharedPublisherRouteOffices = 0;
  let zeroRouteOffices = 0;
  let oneRouteOffices = 0;
  let twoRouteOffices = 0;
  let rebindRequiredOffices = 0;

  for (const record of records) {
    if (seenKeys.has(record.watch_key)) {
      duplicateKeys += 1;
    } else {
      seenKeys.add(record.watch_key);
    }
    if (record.rebind_required) rebindRequiredOffices += 1;
    if (record.lifecycle === 'retired_rebind_required') {
      retiredRebindOffices += 1;
      continue;
    }
    if (record.lifecycle === 'dissolved') {
      dissolvedOffices += 1;
      continue;
    }

    activeOffices += 1;
    if (record.missing_slug) missingSlugOffices += 1;
    if (!record.election_schedule.has_scheduled_date) unscheduledActiveOffices += 1;

    if (record.capacity_mode === 'sized' && record.sized_slots !== null) {
      sizedOffices += 1;
      totalSizedSlots += record.sized_slots;
      totalNamedSlots += record.named_slots.length;
      totalVacantSlots += record.vacant_slots.length;
      if (record.unresolved_pool?.kind === 'unresolved_multiplicity') {
        totalUnresolvedSlots += record.unresolved_pool.count;
      }
      if (record.named_slots.length === record.sized_slots) {
        filledActiveOffices += 1;
      }
    } else {
      if (record.capacity_mode === 'placeholder') {
        placeholderOffices += 1;
      } else {
        unknownSizeOffices += 1;
      }
      if (record.named_slots.length > 0 || record.vacant_slots.length > 0) {
        assignedPlaceholders += 1;
      }
    }

    if (record.routes.shared_failure_risk) sharedPublisherRouteOffices += 1;
    if (record.routes.route_count === 0) zeroRouteOffices += 1;
    else if (record.routes.route_count === 1) oneRouteOffices += 1;
    else twoRouteOffices += 1;
  }

  const slotsBalanced =
    totalSizedSlots === totalNamedSlots + totalVacantSlots + totalUnresolvedSlots;

  return {
    total_records: records.length,
    active_offices: activeOffices,
    retired_rebind_offices: retiredRebindOffices,
    dissolved_offices: dissolvedOffices,
    missing_slug_offices: missingSlugOffices,
    sized_offices: sizedOffices,
    unknown_size_offices: unknownSizeOffices,
    placeholder_offices: placeholderOffices,
    filled_active_offices: filledActiveOffices,
    unscheduled_active_offices: unscheduledActiveOffices,
    total_sized_slots: totalSizedSlots,
    total_named_slots: totalNamedSlots,
    total_vacant_slots: totalVacantSlots,
    total_unresolved_slots: totalUnresolvedSlots,
    assigned_placeholders: assignedPlaceholders,
    duplicate_watch_keys: duplicateKeys,
    shared_publisher_route_offices: sharedPublisherRouteOffices,
    zero_route_offices: zeroRouteOffices,
    one_route_offices: oneRouteOffices,
    two_route_offices: twoRouteOffices,
    unresolved_migrations: unresolvedMigrations.length,
    rebind_required_offices: rebindRequiredOffices,
    slots_balanced: slotsBalanced,
  };
}

/** Verifies every structural, slot-balance, placeholder-safety, and route invariant on a watch run. */
export function verifyOfficeWatchInvariants(
  result: Pick<UpsertOfficeWatchResult, 'records' | 'unresolvedMigrations'>,
): OfficeWatchAuditResult {
  const failures: string[] = [];
  const seenKeys = new Set<string>();

  for (const record of result.records) {
    const parsed = OfficeWatchRecordSchema.safeParse(record);
    if (!parsed.success) {
      failures.push(
        `schema violation on ${record.watch_key}: ${parsed.error.issues[0]?.message ?? 'invalid'}`,
      );
    }
    if (seenKeys.has(record.watch_key)) {
      failures.push(`duplicate watch_key: ${record.watch_key}`);
    }
    seenKeys.add(record.watch_key);

    if (record.capacity_mode !== 'sized') {
      if (record.sized_slots !== null) {
        failures.push(`non-sized office has numeric sized_slots: ${record.watch_key}`);
      }
      if (record.named_slots.length > 0 || record.vacant_slots.length > 0) {
        failures.push(
          `placeholder or unknown-size office assigned numeric slot: ${record.watch_key}`,
        );
      }
      if (record.unresolved_pool?.kind !== 'unresolved_capacity') {
        failures.push(`non-sized office missing unresolved capacity pool: ${record.watch_key}`);
      }
    } else if (record.sized_slots !== null) {
      const unresolvedCount =
        record.unresolved_pool?.kind === 'unresolved_multiplicity'
          ? record.unresolved_pool.count
          : 0;
      const sum = record.named_slots.length + record.vacant_slots.length + unresolvedCount;
      if (sum !== record.sized_slots) {
        failures.push(
          `slot balance mismatch on ${record.watch_key}: ${String(sum)} !== ${String(record.sized_slots)}`,
        );
      }
    }

    if (record.routes.primary !== null && record.routes.secondary !== null) {
      const expectedShared = sharesPublisherFailureRisk(
        record.routes.primary.publisher,
        record.routes.secondary.publisher,
      );
      if (record.routes.shared_failure_risk !== expectedShared) {
        failures.push(`shared_failure_risk mismatch on ${record.watch_key}`);
      }
    }
  }

  for (const migration of result.unresolvedMigrations) {
    const parsed = UnresolvedMigrationSchema.safeParse(migration);
    if (!parsed.success) {
      failures.push(
        `migration schema violation on ${migration.migration_id}: ${parsed.error.issues[0]?.message ?? 'invalid'}`,
      );
    }
    if (!migration.historical_observations_retained) {
      failures.push(`migration ${migration.migration_id} failed to retain historical observations`);
    }
  }

  const summary = summarizeOfficeWatch(result.records, result.unresolvedMigrations);
  if (!summary.slots_balanced) {
    failures.push('aggregate sized slots do not equal named + vacant + unresolved');
  }
  if (summary.assigned_placeholders !== 0) {
    failures.push(`assigned_placeholders must be 0, got ${String(summary.assigned_placeholders)}`);
  }
  if (summary.duplicate_watch_keys !== 0) {
    failures.push(`duplicate_watch_keys must be 0, got ${String(summary.duplicate_watch_keys)}`);
  }

  return {
    passed: failures.length === 0,
    failures,
    summary,
  };
}

function fieldMetaToProof(
  meta: FieldMetaRow | undefined,
  placedAt: string | null,
  publishedAt: string | null,
): WatchProofInput | undefined {
  if (meta === undefined) {
    return undefined;
  }
  return {
    source_url: meta.source_url,
    quote: meta.quote,
    rule_citation: meta.rule_citation ?? null,
    timestamps: {
      seen_at: meta.checked_at,
      printed_on: meta.stated_on ?? null,
      placed_at: placedAt,
      published_at: publishedAt,
    },
  };
}

function addIsoDays(day: string, deltaDays: number): string {
  const ms = Date.parse(`${day}T00:00:00.000Z`);
  return new Date(ms + deltaDays * 86_400_000).toISOString().slice(0, 10);
}

const TRANSITION_WINDOW_DAYS = 14;

/**
 * Convenience adapter projecting standard stage rows (`BOffice`, `OfficeRefRow`, `BOfficeholder`,
 * `BElection`, `ElectRow`, `VacancyRow`) into an `UpsertOfficeWatchInput` for shadow-mode runs.
 * Populates `fieldProofsByOffice` strictly from each field's own evidence (structural seat proof
 * never renews `holder`, and holder proof never renews `office_exists`) and derives explicit
 * transition and overdue keys from term-end and takes-office boundaries.
 */
export function buildOfficeWatchInputFromStageRows(input: {
  readonly state: string;
  readonly now: string;
  readonly today: string;
  readonly editionVersion?: string | null | undefined;
  readonly mapVintage?: string | null | undefined;
  readonly offices: readonly BOffice[];
  readonly officeRefs: readonly OfficeRefRow[];
  readonly officeholders: readonly BOfficeholder[];
  readonly elections?: readonly BElection[] | undefined;
  readonly elects?: readonly ElectRow[] | undefined;
  readonly vacancies?: readonly VacancyRow[] | undefined;
  readonly previousRecords?: readonly OfficeWatchRecord[] | undefined;
  readonly previousMigrations?: readonly UnresolvedMigration[] | undefined;
  readonly previousSlugRegistry?: SlugRegistry | undefined;
  readonly routesByOffice?: ReadonlyMap<string, readonly SourceRouteInput[]> | undefined;
  readonly fieldProofsByOffice?:
    | ReadonlyMap<string, Readonly<Partial<Record<OfficeWatchFieldName, WatchProofInput>>>>
    | undefined;
  readonly blockedFieldsByOffice?:
    ReadonlyMap<string, Readonly<Partial<Record<OfficeWatchFieldName, string>>>> | undefined;
  readonly inapplicableFieldsByOffice?:
    ReadonlyMap<string, Readonly<Partial<Record<OfficeWatchFieldName, string>>>> | undefined;
  readonly transitionKeys?: ReadonlySet<string> | undefined;
  readonly overdueKeys?: ReadonlySet<string> | undefined;
}): UpsertOfficeWatchInput {
  const refBySlug = new Map<string, OfficeRefRow>(input.officeRefs.map((ref) => [ref.slug, ref]));
  const transitionHorizon = addIsoDays(input.today, TRANSITION_WINDOW_DAYS);
  const derivedTransitionKeys = new Set<string>(input.transitionKeys ?? []);
  const derivedOverdueKeys = new Set<string>(input.overdueKeys ?? []);

  const holdersByOffice = new Map<string, BOfficeholder[]>();
  for (const holder of input.officeholders) {
    const list = holdersByOffice.get(holder.office_key) ?? [];
    list.push(holder);
    holdersByOffice.set(holder.office_key, list);

    const isActiveToday =
      isCurrentHolder({ until: holder.until ?? null }, input.today) &&
      (holder.since === null || holder.since <= input.today);
    if (isActiveToday) {
      const endBoundary = holder.term_end ?? holder.until ?? null;
      if (endBoundary !== null && IsoDateSchema.safeParse(endBoundary).success) {
        if (endBoundary < input.today) {
          derivedTransitionKeys.add(holder.office_key);
          derivedOverdueKeys.add(holder.office_key);
        } else if (endBoundary <= transitionHorizon) {
          derivedTransitionKeys.add(holder.office_key);
        }
      }
    }
  }

  for (const elect of input.elects ?? []) {
    if (elect.takes_office_on !== null && IsoDateSchema.safeParse(elect.takes_office_on).success) {
      if (elect.takes_office_on <= input.today) {
        derivedTransitionKeys.add(elect.office_key);
        derivedOverdueKeys.add(elect.office_key);
      } else if (elect.takes_office_on <= transitionHorizon) {
        derivedTransitionKeys.add(elect.office_key);
      }
    }
  }

  const electionsByOffice = new Map<string, BElection[]>();
  for (const election of input.elections ?? []) {
    const list = electionsByOffice.get(election.office_key) ?? [];
    list.push(election);
    electionsByOffice.set(election.office_key, list);
  }

  const fieldProofsByOffice = new Map<
    string,
    Partial<Record<OfficeWatchFieldName, WatchProofInput>>
  >();

  const officeInputs: OfficeWatchOfficeInput[] = input.offices.map((office) => {
    const ref = refBySlug.get(office.slug);
    const structuralProof = fieldMetaToProof(
      office.field_meta['seats'] ??
        office.field_meta['title'] ??
        office.field_meta['office_type_id'],
      input.now,
      null,
    );
    const fieldProofs: Partial<Record<OfficeWatchFieldName, WatchProofInput>> = {};
    if (structuralProof !== undefined) {
      fieldProofs.office_exists = structuralProof;
    }

    // Populate `holder` strictly from current officeholders' own `person` evidence.
    const currentHolders = (holdersByOffice.get(office.slug) ?? []).filter(
      (holder) =>
        isCurrentHolder({ until: holder.until ?? null }, input.today) &&
        (holder.since === null || holder.since <= input.today),
    );
    const holderProofs = currentHolders
      .map((holder) => fieldMetaToProof(holder.field_meta['person'], input.now, null))
      .filter((proof): proof is WatchProofInput => proof !== undefined)
      .sort((a, b) =>
        byteOrder(
          proofObservationDayForSort(normalizeWatchProof(a)),
          proofObservationDayForSort(normalizeWatchProof(b)),
        ),
      );
    if (holderProofs[0] !== undefined) {
      fieldProofs.holder = holderProofs[0];
    }

    const contactProof = fieldMetaToProof(
      office.field_meta['contact_url'] ?? office.field_meta['body_page_url'],
      input.now,
      null,
    );
    if (contactProof !== undefined) fieldProofs.office_contact = contactProof;

    const payProof = fieldMetaToProof(
      office.field_meta['pay_kind'] ??
        office.field_meta['pay_annual_cents'] ??
        office.field_meta['pay_amount_cents'],
      input.now,
      null,
    );
    if (payProof !== undefined) fieldProofs.pay = payProof;

    const eligibilityProof = fieldMetaToProof(office.field_meta['eligibility'], input.now, null);
    if (eligibilityProof !== undefined) fieldProofs.eligibility = eligibilityProof;

    const partyProof = fieldMetaToProof(
      office.field_meta['partisan'] ?? office.field_meta['party_selection'],
      input.now,
      null,
    );
    if (partyProof !== undefined) fieldProofs.party_or_nonpartisan = partyProof;

    const howToRunProof = fieldMetaToProof(
      office.field_meta['where_to_file'] ??
        office.field_meta['filing_fee_cents'] ??
        office.field_meta['signatures_required'],
      input.now,
      null,
    );
    if (howToRunProof !== undefined) fieldProofs.how_to_run = howToRunProof;

    const meetingsProof = fieldMetaToProof(office.field_meta['meeting_times'], input.now, null);
    if (meetingsProof !== undefined) fieldProofs.meetings = meetingsProof;

    const powersProof = fieldMetaToProof(office.field_meta['powers'], input.now, null);
    if (powersProof !== undefined) fieldProofs.powers = powersProof;

    const mapProof = fieldMetaToProof(office.field_meta['district_key'], input.now, null);
    if (mapProof !== undefined) fieldProofs.map = mapProof;

    const electionProofMeta = (electionsByOffice.get(office.slug) ?? [])
      .map((e) => e.field_meta['election_date'])
      .find((m) => m !== undefined);
    const termProof = fieldMetaToProof(
      office.field_meta['term_years'] ?? electionProofMeta,
      input.now,
      null,
    );
    if (termProof !== undefined) fieldProofs.term_and_next_election = termProof;

    const callerOverrides = input.fieldProofsByOffice?.get(office.slug);
    if (callerOverrides !== undefined) {
      Object.assign(fieldProofs, callerOverrides);
    }
    if (Object.keys(fieldProofs).length > 0) {
      fieldProofsByOffice.set(office.slug, fieldProofs);
    }

    return {
      state: input.state,
      jurisdiction_key: office.jurisdiction_key,
      jurisdiction_kind: ref?.jurisdiction_kind ?? null,
      template_key: ref?.template_key ?? null,
      office_type_id: office.office_type_id,
      district_key: office.district_key,
      map_vintage: input.mapVintage ?? null,
      term_group: ref?.stagger_group ?? null,
      legacy_identity: ref?.identity ?? null,
      slug: office.slug,
      slug_from: ref?.slug_from ?? null,
      placeholder: office.placeholder,
      seat_count_known:
        office.seat_count_known === false || ref?.seat_count_known === false ? false : true,
      seats_known: office.seats_known ?? null,
      seats: office.seats,
      body_size: office.body_size,
      elected_in_part: ref?.elected_in_part === true,
      body_page_url: office.body_page_url ?? null,
      contact_url: office.contact_url ?? null,
      proof: structuralProof,
    };
  });

  // Carry over any caller fieldProofs keyed by watch_key or legacy_identity as well.
  for (const [key, proofs] of input.fieldProofsByOffice ?? []) {
    if (!fieldProofsByOffice.has(key)) {
      fieldProofsByOffice.set(key, { ...proofs });
    }
  }

  const holderInputs: WatchHolderObservation[] = input.officeholders.map((holder) => ({
    office_lookup: holder.office_key,
    person_key: holder.person_key,
    seat_id: holder.seat_label,
    since: holder.since,
    term_end: holder.term_end,
    term_ended_on: holder.term_ended_on ?? null,
    until: holder.until,
    proof: fieldMetaToProof(holder.field_meta['person'], input.now, null),
  }));

  const electionInputs: WatchElectionInput[] = (input.elections ?? []).map((election) => ({
    office_lookup: election.office_key,
    election_date: election.election_date,
    kind: election.kind,
  }));

  const pendingWinnerInputs: PendingWinnerInput[] = (input.elects ?? []).map((elect) => ({
    office_lookup: elect.office_key,
    person_key: elect.person_key,
    result_key: elect.result_key,
    election_date: elect.election_date,
    takes_office_on: elect.takes_office_on,
    basis: elect.basis,
    proof: {
      source_url: elect.source_url,
      timestamps: {
        seen_at: elect.checked_at,
        placed_at: input.now,
      },
    },
  }));

  const vacancyInputs: WatchVacancyObservation[] = (input.vacancies ?? []).map((vacancy) => ({
    office_lookup: vacancy.office_key,
    vacant_since: vacancy.start,
    seat_id: vacancy.seat_label,
    proof: {
      source_url: vacancy.source_url,
      timestamps: {
        seen_at: vacancy.checked_at,
        placed_at: input.now,
      },
    },
  }));

  return {
    now: input.now,
    today: input.today,
    editionVersion: input.editionVersion,
    offices: officeInputs,
    previousRecords: input.previousRecords,
    previousMigrations: input.previousMigrations,
    previousSlugRegistry: input.previousSlugRegistry,
    holders: holderInputs,
    vacancies: vacancyInputs,
    elections: electionInputs,
    pendingWinners: pendingWinnerInputs,
    routesByOffice: input.routesByOffice,
    fieldProofsByOffice,
    blockedFieldsByOffice: input.blockedFieldsByOffice,
    inapplicableFieldsByOffice: input.inapplicableFieldsByOffice,
    transitionKeys: derivedTransitionKeys.size > 0 ? derivedTransitionKeys : undefined,
    overdueKeys: derivedOverdueKeys.size > 0 ? derivedOverdueKeys : undefined,
  };
}
