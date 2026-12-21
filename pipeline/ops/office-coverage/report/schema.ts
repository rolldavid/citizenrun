// The shapes the office-coverage report writes: the edition it measured, one ledger per state and
// the summary. Counts, versions, checksums and office slugs only: no value, quote, name or person key.
import { IsoInstantSchema, SlugSchema, StateCodeSchema } from '@citizenrun/shared';
import { z } from 'zod';
import { CELL_STATUSES, EVIDENCE_QUALITIES, REQUIREMENTS } from '../catalog/index.ts';

/** The reader's own version: a change to what is counted or how bumps it, and reports of two readers do not compare. */
export const READER_VERSION = 2;

/** The planning horizon: elections from the as-of day through this many days later are measured. */
export const HORIZON_DAYS = 730;

/** At most this many gap keys are kept per state; the rest are counted. */
export const GAP_KEYS_MAX = 5000;

const count = z.int().min(0);
const Hex64 = z.string().regex(/^[0-9a-f]{64}$/);
const VersionText = z.string().regex(/^\d{8}T\d{6}Z-(full|filings|records|money)$/);
const IsoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/** `<as-of stamp>-<12 hex of the edition digest>`. */
export const ReportIdSchema = z.string().regex(/^\d{8}T\d{6}Z-[0-9a-f]{12}$/);
export type ReportId = z.infer<typeof ReportIdSchema>;

export const EDITION_KINDS = ['full', 'filings', 'records', 'money'] as const;
export type EditionKind = (typeof EDITION_KINDS)[number];

/** Why an input could not be read; any of them makes the part it feeds incomplete. */
export const INCOMPLETE_CODES = [
  'manifest_missing',
  'manifest_invalid',
  'manifest_moved',
  'manifest_changed',
  'file_unlisted',
  'file_missing',
  'file_changed',
  'file_invalid',
  'report_missing',
  'report_invalid',
] as const;
export type IncompleteCode = (typeof INCOMPLETE_CODES)[number];

export const IncompleteSchema = z.strictObject({
  input: z.string().min(1).max(80), // `full:offices`, `records:manifest`, `coverage_report`
  code: z.enum(INCOMPLETE_CODES),
});
export type Incomplete = z.infer<typeof IncompleteSchema>;

/** One file the report read, with the checksum its manifest gives and the reader verified. */
export const InputFileSchema = z.strictObject({
  name: z.string().min(1).max(60),
  part: z.string().max(80),
  sha256: Hex64,
  bytes: count,
  rows: count,
});

/** One bundle kind of the edition: pinned to one immutable version, explicitly absent, or missing. */
export const KindPinSchema = z.discriminatedUnion('status', [
  z.strictObject({
    status: z.literal('pinned'),
    version: VersionText,
    resolved_from: z.enum(['version', 'pointer']),
    manifest_sha256: Hex64,
    schema_revision: count,
    git_sha: z.string().regex(/^[0-9a-f]{40}$/),
    created_at: IsoInstantSchema,
    files: z.array(InputFileSchema),
  }),
  z.strictObject({ status: z.literal('absent') }),
  z.strictObject({
    status: z.literal('missing'),
    version: z.string().max(64),
    code: z.enum(INCOMPLETE_CODES),
  }),
]);
export type KindPin = z.infer<typeof KindPinSchema>;

/** The scope a report measures: explicit states, and optionally some jurisdictions within them. */
export const ScopeSchema = z.strictObject({
  states: z.array(StateCodeSchema).min(1),
  jurisdictions: z.array(z.string().min(1).max(600)).nullable(),
});
export type Scope = z.infer<typeof ScopeSchema>;

/** Everything a count depends on; two reports compare only when the policy parts agree. */
export const EditionSchema = z.strictObject({
  reader_version: z.int().min(1),
  catalog_revision: z.int().min(1),
  catalog_sha256: Hex64,
  requirements: z.array(z.string()),
  app_sha: z
    .string()
    .regex(/^[0-9a-f]{40}$/)
    .nullable(),
  as_of: IsoInstantSchema,
  horizon_days: z.int().min(1),
  scope: ScopeSchema,
  kinds: z.strictObject({
    full: KindPinSchema,
    filings: KindPinSchema,
    records: KindPinSchema,
    money: KindPinSchema,
  }),
  boundary_vintage: z.string().max(64).nullable(),
  datasets: z.record(z.string(), z.string().max(100)),
  review_versions: z.strictObject({
    records_rule: z.string().max(20).nullable(),
    records_rubric: z.string().max(40).nullable(),
  }),
});
export type Edition = z.infer<typeof EditionSchema>;

const RUN_IDS = REQUIREMENTS.filter((item) => item.dimension === 'run').map((item) => item.id) as [
  string,
  ...string[],
];
const COUNTING_IDS = REQUIREMENTS.filter((item) => item.countsTowardRoute).map(
  (item) => item.id,
) as [string, ...string[]];

/** A count per cell status, every status present. */
export const StatusCountsSchema = z.record(z.enum(CELL_STATUSES), count);
export type StatusCounts = z.infer<typeof StatusCountsSchema>;

export const QualityCountsSchema = z.record(z.enum(EVIDENCE_QUALITIES), count);

export const OPPORTUNITY_STATUSES = [
  'supported',
  'unsupported',
  'no_route',
  'inapplicable',
] as const;
export const WINDOWS = ['open', 'upcoming', 'closed', 'unannounced'] as const;
export type Window = (typeof WINDOWS)[number];

/** A seat's run outcome over the horizon, the best of its opportunities. */
export const SEAT_CODES = [
  'supported',
  'unsupported',
  'no_route',
  'inapplicable',
  'no_election',
  'due_without_election',
  'placeholder',
] as const;
export type SeatCode = (typeof SEAT_CODES)[number];

export const TRACK_KINDS = [
  'party_primary',
  'independent',
  'nonpartisan',
  'write_in',
  'incumbent',
] as const;

export const LEVELS = ['federal', 'state', 'county', 'local', 'special', 'unknown'] as const;

const AgeSchema = z
  .strictObject({ n: count, median_days: count, p95_days: count, checked_after_as_of: count })
  .nullable();

/** The pipeline's side of a tenure's record or funding: collected, joined and complete; the rest is unmeasured. */
const VisibilitySchema = z.strictObject({
  kind: z.enum(['pinned', 'absent']),
  tenures: count,
  joined: count.nullable(),
  complete: count.nullable(),
  cells: StatusCountsSchema,
});

export const StateLedgerSchema = z.strictObject({
  inputs: z.record(z.string(), count), // rows read per `<kind>:<file>` for this scope
  duplicates: z.record(z.string(), count),
  discovery: z.strictObject({
    universe: z.null(), // no independent inventory in the edition: the expected universe is unresolved
    jurisdictions: count,
    offices: count,
    seat_capacity: count,
    placeholders: count,
    offices_by_level: z.record(z.enum(LEVELS), count),
    coverage_report_offices: count.nullable(),
    coverage_report_agrees: z.boolean().nullable(),
  }),
  run: z.strictObject({
    horizon: z.strictObject({ from: IsoDate, to: IsoDate }),
    elections: z.strictObject({ in_horizon: count, past: count, beyond_horizon: count }),
    opportunities: z.strictObject({
      total: count,
      by_status: z.record(z.enum(OPPORTUNITY_STATUSES), count),
      by_window: z.record(z.enum(WINDOWS), z.record(z.enum(OPPORTUNITY_STATUSES), count)),
      cross_track_only: count,
    }),
    routes: z.strictObject({
      evaluated: count,
      applicable: count,
      supported: count,
      incumbent: count,
      inapplicable: count,
      unmeasured_only: count,
      by_track: z.record(
        z.enum(TRACK_KINDS),
        z.strictObject({ applicable: count, supported: count }),
      ),
    }),
    // Reader 2+. Counts route instances, except offices (distinct office slugs).
    // Supported requires every other counting cell, including dates. Additional
    // excludes hosted/portal overlap and absent (unmeasured) forms files.
    official_links: z
      .strictObject({
        matched: count,
        offices: count,
        supported: count,
        additional: count,
      })
      .optional(),
    requirements: z.record(z.enum(RUN_IDS), StatusCountsSchema),
    intersections: z.array(z.strictObject({ through: z.enum(COUNTING_IDS), usable: count })),
    first_failure: z.record(z.enum(COUNTING_IDS), count),
    quality: QualityCountsSchema,
    templates: z.strictObject({ state: count, none: count, errors: count }),
    source_age: AgeSchema,
    seats: z.record(z.enum(SEAT_CODES), count),
  }),
  holder: z.strictObject({
    seats: count,
    occupied: count,
    unresolved: count,
    tenures: count,
    requirements: z.strictObject({
      'holder.occupant': StatusCountsSchema,
      'holder.term': StatusCountsSchema,
    }),
  }),
  record: VisibilitySchema,
  funding: VisibilitySchema,
  support: z
    .strictObject({
      source: z.enum(['filings', 'full']),
      candidacies: count,
      out_of_horizon: count,
      unlinked: count.nullable(),
      requirements: z.strictObject({
        'support.candidacy': StatusCountsSchema,
        'support.action': StatusCountsSchema,
      }),
      links: z.strictObject({ reachable: count, unreachable: count, unchecked: count }),
    })
    .nullable(),
});
export type StateLedger = z.infer<typeof StateLedgerSchema>;

/** `reports/office-coverage/<id>/states/<ST>.json`. */
export const StateReportSchema = z.strictObject({
  version: z.literal(1),
  report_id: ReportIdSchema,
  state: StateCodeSchema,
  status: z.enum(['complete', 'incomplete']),
  incomplete: z.array(IncompleteSchema),
  ledger: StateLedgerSchema.nullable(), // null when incomplete: a partial read is never counted
  /** Each seat's run outcome, by office slug in byte order (safe gap keys for same-seat comparison). */
  seats: z.record(SlugSchema, z.enum(SEAT_CODES)).nullable(),
  /** `<office slug>|<election date>|<kind>|<first failed requirement or no_route>`, in byte order. */
  gaps: z.strictObject({ keys: z.array(z.string().max(300)), truncated: count }).nullable(),
});
export type StateReport = z.infer<typeof StateReportSchema>;

export const DeferredSchema = z.strictObject({
  item: z.string().min(1).max(80),
});

/** `reports/office-coverage/<id>/summary.json`. */
export const SummarySchema = z.strictObject({
  version: z.literal(1),
  report_id: ReportIdSchema,
  status: z.enum(['complete', 'incomplete']),
  incomplete: z.array(IncompleteSchema),
  edition: EditionSchema,
  states: z.array(
    z.strictObject({
      state: StateCodeSchema,
      status: z.enum(['complete', 'incomplete']),
      key: z.string().max(200),
    }),
  ),
  /** Joins the pipeline cannot attest; their cells read unmeasured, never missing. */
  unsupported_joins: z.array(z.string().min(1).max(80)),
  deferred: z.array(DeferredSchema),
});
export type Summary = z.infer<typeof SummarySchema>;

/** One counter of two state ledgers; a counter absent on either side is unmeasured, never 0. */
export const CounterRowSchema = z.discriminatedUnion('status', [
  z.strictObject({
    status: z.literal('measured'),
    path: z.string().max(200),
    before: count,
    after: count,
    delta: z.int(),
  }),
  z.strictObject({
    status: z.literal('unmeasured'),
    path: z.string().max(200),
    before: count.nullable(),
    after: count.nullable(),
  }),
]);
export type CounterRow = z.infer<typeof CounterRowSchema>;

export const SEAT_CHANGES = [
  'gained',
  'lost',
  'unchanged',
  'newly_applicable',
  'no_longer_applicable',
  'added',
  'retired',
  'unmeasured',
] as const;
export type SeatChange = (typeof SEAT_CHANGES)[number];

/** `reports/office-coverage/<after id>/compare/<before id>.json`. */
export const ComparisonSchema = z.strictObject({
  version: z.literal(1),
  before: ReportIdSchema,
  after: ReportIdSchema,
  comparable: z.boolean(),
  /** Why the two do not compare: the reader, catalog, horizon or scope differ. */
  reasons: z.array(z.string().max(80)),
  states: z.array(
    z.strictObject({
      state: StateCodeSchema,
      status: z.enum(['compared', 'unmeasured']),
      seats: z.record(z.enum(SEAT_CHANGES), count),
      /** Slugs of seats that were supported and no longer are, in byte order, at most GAP_KEYS_MAX. */
      lost: z.array(SlugSchema),
      counters: z.array(CounterRowSchema),
    }),
  ),
});
export type Comparison = z.infer<typeof ComparisonSchema>;
