// Per-directory funnel accounting from stage 9b through post-bundle reconciliation,
// plus per-state officeholder drop detection. Strictly counts, keys, and drop reasons only:
// never person names, person keys, or contact data.
import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import { BundleManifestSchema } from '@citizenrun/shared';
import type { BOffice, BOfficeholder } from '@citizenrun/shared';
import { z } from 'zod';
import { bucketKeys } from '../lib/bucket.ts';
import { readNdjsonGz } from '../lib/ndjson.ts';
import type { RunContext } from '../lib/runner.ts';
import { currentLoads } from './load-status.ts';
import type { LoadStatusReason, LoadStatusResult } from './load-status.ts';
import type { ExpectedDirectoryLossEntry } from '../lib/data-files.ts';

/** Stage 9b output file holding one funnel row per registered directory of the state. */
export const DIRECTORY_FUNNEL_FILE = 'directory_funnel';

/** Minimum unexpected lost people on a single list to qualify for a nightly work-order alarm. */
export const DIRECTORY_WORK_ORDER_MIN_LOST = 25;

/** Minimum unexpected lost people when at least 1/3 of a list's names are lost. */
export const DIRECTORY_WORK_ORDER_MIN_SHARE_LOST = 10;

/** Consecutive nights a list must qualify before a work order is triggered. */
export const DIRECTORY_WORK_ORDER_CONSECUTIVE_NIGHTS = 2;

/** Days a cached copy of a non-answering directory stays live before expiry. */
export const SILENT_DIRECTORY_EXPIRY_DAYS = 21;

/** Days-remaining threshold for flagging a silent directory approaching 21-day expiry. */
export const SILENT_DIRECTORY_WARNING_DAYS = 7;

/** Default threshold for warning on unexpected per-state officeholder drops. */
export const STATE_HOLDER_DROP_MIN_PERCENT = 1;

/** Threshold for raising a structured overnight per-state officeholder drop alarm. */
export const STATE_HOLDER_DROP_ALARM_PERCENT = 5;

/** Minimum absolute per-state drop required before raising a drop warning or alarm. */
export const STATE_HOLDER_DROP_MIN_COUNT = 10;

/** Minimum directory_out_of_scope count (strictly greater than) before raising a reader alarm. */
export const DIRECTORY_OUT_OF_SCOPE_ALARM_COUNT = 100;

const MANIFEST_FILE = 'manifest.json';

export const DirectoryFunnelStatusSchema = z.enum([
  'ok',
  'empty',
  'failed',
  'skipped',
  'cached',
  'not_due',
]);
export type DirectoryFunnelStatus = z.infer<typeof DirectoryFunnelStatusSchema>;

export const DirectoryLossReasonSchema = z.enum([
  'schema_unkept',
  'unit_unmatched',
  'office_unmatched',
  'office_not_body',
  'seat_unknown',
  'precinct_vtd_unverified',
  'not_current',
  'directory_out_of_scope',
  'manual_out_of_scope',
  'retained_expired',
  'roster_over_seats',
  'merge_replaced',
  'roster_personal',
  'name_key_missing',
]);
export type DirectoryLossReason = z.infer<typeof DirectoryLossReasonSchema>;

export const DirectoryBundleDropReasonSchema = z.enum([
  'precinct_ramp_dropped',
  'office_missing_in_bundle',
  'bundle_filtered',
]);
export type DirectoryBundleDropReason = z.infer<typeof DirectoryBundleDropReasonSchema>;

const OfficeCountMapSchema = z.record(z.string().min(1).max(200), z.int().positive());

/** Stage 9b per-directory funnel row: strictly counts, keys, and drop reasons (zero PII). */
export const DirectoryFunnelRowSchema = z.strictObject({
  directory: z.string().min(1).max(120),
  state: z.string().regex(/^[A-Z]{2}$/),
  status: DirectoryFunnelStatusSchema,
  raw_outcome: z.string().min(1).max(40).optional(),
  rows_read: z.int().nonnegative(),
  holders_read: z.int().nonnegative().optional(),
  rows_matched: z.int().nonnegative(),
  people_seated: z.int().nonnegative(),
  sole_source: z.int().nonnegative(),
  confirmed_source: z.int().nonnegative(),
  loss_reasons: z.partialRecord(DirectoryLossReasonSchema, z.int().positive()),
  last_good_read_on: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  /**
   * Seated holder counts keyed strictly by public office slug (never person keys or names),
   * used after bundle merge and precinct ramp to compute `people_landed`.
   */
  seated_by_office: OfficeCountMapSchema.optional(),
});
export type DirectoryFunnelRow = z.infer<typeof DirectoryFunnelRowSchema>;

/** Per-directory merge attribution produced by `mergeRosterHolders`. */
export type DirectoryMergeAttribution = {
  readonly peopleSeated: number;
  readonly soleSource: number;
  readonly confirmedSource: number;
  readonly lossReasons: Readonly<Partial<Record<DirectoryLossReason, number>>>;
  readonly seatedByOffice: Readonly<Record<string, number>>;
};

/** Post-bundle reconciled funnel row for one directory (counts and reasons only). */
export type BundleDirectoryFunnelRow = {
  readonly directory: string;
  readonly state: string;
  readonly status: DirectoryFunnelStatus;
  readonly raw_outcome?: string;
  readonly rows_read: number;
  readonly holders_read?: number;
  readonly rows_matched: number;
  readonly people_seated: number;
  readonly sole_source: number;
  readonly confirmed_source: number;
  readonly people_landed: number;
  readonly loss_reasons: Readonly<Partial<Record<DirectoryLossReason, number>>>;
  readonly dropped_in_bundle: Readonly<Partial<Record<DirectoryBundleDropReason, number>>>;
  readonly last_good_read_on?: string;
};

/** Alarm category for a directory reader that returned no rows, placed no people, or dropped too many out-of-scope rows. */
export type DirectoryReaderAlarmKind = 'zero_rows' | 'zero_placement' | 'high_out_of_scope';

/** Structured per-reader alarm emitted after bundle reconciliation (strictly zero PII). */
export type DirectoryReaderAlarm = {
  readonly directory: string;
  readonly state: string;
  readonly kind: DirectoryReaderAlarmKind;
  readonly status: DirectoryFunnelStatus;
  readonly outcome: string;
  readonly rows_read: number;
  readonly names_read: number;
  readonly rows_matched: number;
  readonly people_seated: number;
  readonly people_landed: number;
  readonly main_reason: string | null;
  readonly last_good_read_on: string | null;
};

/** Non-blocking manifest check summarizing alarmed directory readers. */
export type DirectoryReaderAlarmCheck = {
  readonly name: string;
  readonly passed: true;
  readonly detail: string;
};

/** Per-state unexpected officeholder drop relative to a previous accepted baseline. */
export type StateHolderDrop = {
  readonly state: string;
  readonly previous: number;
  readonly current: number;
  readonly dropped: number;
  readonly drop_percent: number;
  readonly term_ended_dropped?: number;
  readonly unexplained_dropped?: number;
  readonly unexplained_drop_percent?: number;
};

export type PreviousStateHolderUnavailableReason =
  | LoadStatusReason
  | 'no_accepted_full'
  | 'manifest_missing'
  | 'files_missing'
  | 'file_unverified'
  | 'read_error';

export type PreviousStateHolderCountsResult =
  | {
      readonly status: 'ok';
      readonly version: string;
      readonly counts: ReadonlyMap<string, number>;
      readonly termEndedByState?: ReadonlyMap<string, number>;
      readonly termEndedKeysByState?: ReadonlyMap<string, ReadonlySet<string>>;
      readonly activeLocalMayorKeys?: ReadonlySet<string>;
    }
  | {
      readonly status: 'unavailable';
      readonly reason: PreviousStateHolderUnavailableReason;
      readonly version?: string;
    };

/** Structured manifest check surfaced when a state drops past the overnight alarm threshold. */
export type StateHolderDropAlarmCheck = {
  readonly name: string;
  readonly passed: boolean;
  readonly detail: string;
};

/** Aggregate post-bundle directory funnel summary and state-level drop warnings. */
export type BundleDirectoryFunnelSummary = {
  readonly directories: readonly BundleDirectoryFunnelRow[];
  readonly totals: {
    readonly directories: number;
    readonly zero_row_directories: number;
    readonly zero_placement_directories: number;
    readonly alarmed_directories: number;
    readonly failed_directories: number;
    readonly rows_read: number;
    readonly rows_matched: number;
    readonly people_seated: number;
    readonly sole_source: number;
    readonly confirmed_source: number;
    readonly people_landed: number;
    readonly dropped_in_bundle: number;
  };
  readonly currentHoldersByState: Readonly<Record<string, number>>;
  readonly stateDrops: readonly StateHolderDrop[];
  readonly stateDropAlarms: readonly StateHolderDrop[];
  readonly readerAlarms: readonly DirectoryReaderAlarm[];
  readonly baselineVersion: string | null;
  readonly comparisonUnavailableReason: PreviousStateHolderUnavailableReason | null;
};

export type DirectoryPlacementTelemetryInput = {
  readonly directory: string;
  readonly rows: number;
  readonly holders?: number;
  readonly placed: number;
  readonly dropReasons: Readonly<Partial<Record<string, number>>>;
};

export type BuildStateDirectoryFunnelInput = {
  readonly state: string;
  /** Every registered directory key for this state (including 0-row, skipped, failed, and gated keys). */
  readonly registeredDirectories: readonly string[];
  /** Stored or refreshed outcomes per directory key. */
  readonly outcomes: Readonly<Record<string, string>>;
  /** Freshly read raw row counts before schema filtering (only for directories read in this run). */
  readonly freshRawRows?: ReadonlyMap<string, number>;
  /** Freshly read raw outcomes (only for directories attempted in this run). */
  readonly freshOutcomes?: ReadonlyMap<string, string>;
  /** Raw rows rejected by schema validation during fresh reads, per directory. */
  readonly schemaUnkept?: ReadonlyMap<string, number>;
  /** Stored kept row counts per directory (used when a directory was cached rather than freshly read). */
  readonly storedRowsByDirectory: ReadonlyMap<string, number>;
  /** Optional named-people counts per directory (when distinct from total rows read). */
  readonly holdersReadByDirectory?: ReadonlyMap<string, number>;
  /** Optional ISO date (YYYY-MM-DD) of the last good read per directory. */
  readonly lastGoodReadOnByDirectory?: ReadonlyMap<string, string>;
  /** Directories explicitly skipped because they are idle, gated, or outside rotation/cadence. */
  readonly notDueDirectories?: ReadonlySet<string>;
  /** Per-directory placement telemetry from `placeDirectoryRows` (and any saved-report placement). */
  readonly placementTelemetry?: readonly DirectoryPlacementTelemetryInput[];
  /** Total matched holdings per directory prior to fallback filtering and merge. */
  readonly matchedHoldingsByDirectory: ReadonlyMap<string, number>;
  /** Holdings dropped by fallback filters before `mergeRosterHolders`, per directory. */
  readonly fallbackReplacedByDirectory?: ReadonlyMap<string, number>;
  /** Surviving seated counts and merge-stage losses from `mergeRosterHolders`. */
  readonly mergeAttribution: Readonly<Record<string, DirectoryMergeAttribution>>;
};

function hasHighCodeUnit(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    if (value.charCodeAt(i) >= 0xd800) return true;
  }
  return false;
}

function byteOrder(a: string, b: string): number {
  if (a === b) return 0;
  if (!hasHighCodeUnit(a) && !hasHighCodeUnit(b)) {
    return a < b ? -1 : 1;
  }
  return Buffer.compare(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

function mapPlacementDropReason(raw: string): DirectoryLossReason | null {
  if (raw === 'no_office') return 'office_unmatched';
  const parsed = DirectoryLossReasonSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

function addPositive(
  target: Partial<Record<DirectoryLossReason, number>>,
  reason: DirectoryLossReason,
  delta: number,
): void {
  if (delta <= 0) return;
  target[reason] = (target[reason] ?? 0) + delta;
}

function sortedPositiveRecord<K extends string>(
  source: Readonly<Partial<Record<K, number>>>,
): Partial<Record<K, number>> {
  const out: Partial<Record<K, number>> = {};
  for (const key of Object.keys(source).sort(byteOrder) as K[]) {
    const value = source[key];
    if (value !== undefined && value > 0) out[key] = value;
  }
  return out;
}

function classifyStatus(input: {
  readonly freshOutcome: string | undefined;
  readonly storedOutcome: string | undefined;
  readonly rowsRead: number;
  readonly notDue: boolean;
}): DirectoryFunnelStatus {
  const isOk = (outcome: string): boolean => outcome === 'ok' || outcome === 'ok_partly_refused';
  if (input.freshOutcome !== undefined) {
    if (!isOk(input.freshOutcome)) return 'failed';
    return input.rowsRead === 0 ? 'empty' : 'ok';
  }
  if (input.storedOutcome !== undefined) {
    if (!isOk(input.storedOutcome)) return 'failed';
    return input.rowsRead === 0 ? 'empty' : 'cached';
  }
  return input.notDue ? 'not_due' : 'skipped';
}

/**
 * Builds deterministic, strictly counts-only stage 9b funnel rows for every registered directory
 * of a state, ensuring zero-row, failed, skipped, cached, and not-due directories are never omitted.
 */
export function buildStateDirectoryFunnel(
  input: BuildStateDirectoryFunnelInput,
): readonly DirectoryFunnelRow[] {
  const telemetryByDir = new Map<string, DirectoryPlacementTelemetryInput[]>();
  for (const entry of input.placementTelemetry ?? []) {
    const list = telemetryByDir.get(entry.directory) ?? [];
    list.push(entry);
    telemetryByDir.set(entry.directory, list);
  }

  const allKeys = new Set<string>(input.registeredDirectories);
  for (const key of Object.keys(input.outcomes)) allKeys.add(key);
  for (const key of input.freshOutcomes?.keys() ?? []) allKeys.add(key);
  for (const key of input.freshRawRows?.keys() ?? []) allKeys.add(key);
  for (const key of input.storedRowsByDirectory.keys()) allKeys.add(key);
  for (const key of telemetryByDir.keys()) allKeys.add(key);
  for (const key of input.matchedHoldingsByDirectory.keys()) allKeys.add(key);
  for (const key of Object.keys(input.mergeAttribution)) allKeys.add(key);

  const out: DirectoryFunnelRow[] = [];
  for (const directory of [...allKeys].sort(byteOrder)) {
    const freshOutcome = input.freshOutcomes?.get(directory);
    const storedOutcome = input.outcomes[directory];
    const rawOutcome = freshOutcome ?? storedOutcome;
    const storedRows = input.storedRowsByDirectory.get(directory) ?? 0;
    const freshRows = input.freshRawRows?.get(directory);
    const rowsRead = freshRows !== undefined ? freshRows : storedRows;
    const status = classifyStatus({
      freshOutcome,
      storedOutcome,
      rowsRead,
      notDue: input.notDueDirectories?.has(directory) === true,
    });

    const lossReasons: Partial<Record<DirectoryLossReason, number>> = {};
    addPositive(lossReasons, 'schema_unkept', input.schemaUnkept?.get(directory) ?? 0);
    for (const entry of telemetryByDir.get(directory) ?? []) {
      for (const [rawReason, count] of Object.entries(entry.dropReasons)) {
        if (count === undefined || count <= 0) continue;
        const mapped = mapPlacementDropReason(rawReason);
        if (mapped !== null) addPositive(lossReasons, mapped, count);
      }
    }
    addPositive(
      lossReasons,
      'merge_replaced',
      input.fallbackReplacedByDirectory?.get(directory) ?? 0,
    );

    const merge = input.mergeAttribution[directory];
    if (merge !== undefined) {
      for (const [reason, count] of Object.entries(merge.lossReasons)) {
        if (count <= 0) continue;
        const parsed = DirectoryLossReasonSchema.safeParse(reason);
        if (parsed.success) addPositive(lossReasons, parsed.data, count);
      }
    }

    const rowsMatched = input.matchedHoldingsByDirectory.get(directory) ?? 0;
    const peopleSeated = merge?.peopleSeated ?? 0;
    const soleSource = merge?.soleSource ?? 0;
    const confirmedSource = merge?.confirmedSource ?? 0;
    const explicitHoldersRead = input.holdersReadByDirectory?.get(directory);
    const telemetryEntries = telemetryByDir.get(directory) ?? [];
    const telemetryHolders =
      explicitHoldersRead === undefined &&
      telemetryEntries.length > 0 &&
      telemetryEntries.every((entry) => entry.holders !== undefined)
        ? telemetryEntries.reduce((sum, entry) => sum + (entry.holders ?? 0), 0)
        : undefined;
    const holdersRead = explicitHoldersRead ?? telemetryHolders;
    const lastGoodReadOn = input.lastGoodReadOnByDirectory?.get(directory);
    const seatedByOffice =
      merge !== undefined && Object.keys(merge.seatedByOffice).length > 0
        ? sortedPositiveRecord(merge.seatedByOffice)
        : undefined;

    out.push(
      DirectoryFunnelRowSchema.parse({
        directory,
        state: input.state,
        status,
        ...(rawOutcome !== undefined && rawOutcome !== '' ? { raw_outcome: rawOutcome } : {}),
        rows_read: rowsRead,
        ...(holdersRead !== undefined ? { holders_read: holdersRead } : {}),
        rows_matched: rowsMatched,
        people_seated: peopleSeated,
        sole_source: soleSource,
        confirmed_source: confirmedSource,
        loss_reasons: sortedPositiveRecord(lossReasons),
        ...(lastGoodReadOn !== undefined && lastGoodReadOn !== ''
          ? { last_good_read_on: lastGoodReadOn }
          : {}),
        ...(seatedByOffice !== undefined ? { seated_by_office: seatedByOffice } : {}),
      }),
    );
  }
  return out;
}

/**
 * Reconciles stage 9b directory funnel rows against the final bundle's surviving offices and
 * current officeholders (after assembly, precinct ramp, fact merge, and plausibility), computing
 * exact `people_landed` and `dropped_in_bundle` per directory.
 */
export function reconcileBundleDirectoryFunnel(input: {
  readonly rows: readonly DirectoryFunnelRow[];
  readonly finalOffices: readonly Pick<BOffice, 'source_key'>[];
  readonly finalOfficeholders: readonly Pick<BOfficeholder, 'office_key' | 'until'>[];
  readonly rampDroppedOffices?: ReadonlySet<string>;
}): readonly BundleDirectoryFunnelRow[] {
  const finalOfficeKeys = new Set(input.finalOffices.map((o) => o.source_key));
  const currentHoldersByOffice = new Map<string, number>();
  for (const holder of input.finalOfficeholders) {
    if (holder.until !== null) continue;
    currentHoldersByOffice.set(
      holder.office_key,
      (currentHoldersByOffice.get(holder.office_key) ?? 0) + 1,
    );
  }
  const rampDropped = input.rampDroppedOffices ?? new Set<string>();

  return [...input.rows]
    .sort((a, b) => byteOrder(a.state, b.state) || byteOrder(a.directory, b.directory))
    .map((row) => {
      const droppedInBundle: Partial<Record<DirectoryBundleDropReason, number>> = {};
      const addDrop = (reason: DirectoryBundleDropReason, count: number): void => {
        if (count <= 0) return;
        droppedInBundle[reason] = (droppedInBundle[reason] ?? 0) + count;
      };

      let peopleLanded = 0;
      const byOffice = row.seated_by_office;
      if (byOffice !== undefined && Object.keys(byOffice).length > 0) {
        for (const [officeKey, seatedCount] of Object.entries(byOffice)) {
          if (rampDropped.has(officeKey)) {
            addDrop('precinct_ramp_dropped', seatedCount);
            continue;
          }
          if (!finalOfficeKeys.has(officeKey)) {
            addDrop('office_missing_in_bundle', seatedCount);
            continue;
          }
          const surviving = currentHoldersByOffice.get(officeKey) ?? 0;
          const landed = Math.min(seatedCount, surviving);
          peopleLanded += landed;
          if (seatedCount > landed) {
            addDrop('bundle_filtered', seatedCount - landed);
          }
        }
      } else if (row.people_seated > 0) {
        // Fallback for rows written without per-office breakdown: assume seated holders survived.
        peopleLanded = row.people_seated;
      }

      return {
        directory: row.directory,
        state: row.state,
        status: row.status,
        ...(row.raw_outcome !== undefined ? { raw_outcome: row.raw_outcome } : {}),
        rows_read: row.rows_read,
        ...(row.holders_read !== undefined ? { holders_read: row.holders_read } : {}),
        rows_matched: row.rows_matched,
        people_seated: row.people_seated,
        sole_source: row.sole_source,
        confirmed_source: row.confirmed_source,
        people_landed: peopleLanded,
        loss_reasons: sortedPositiveRecord(row.loss_reasons),
        dropped_in_bundle: sortedPositiveRecord(droppedInBundle),
        ...(row.last_good_read_on !== undefined
          ? { last_good_read_on: row.last_good_read_on }
          : {}),
      };
    });
}

function toCountMap(
  source: ReadonlyMap<string, number> | Readonly<Record<string, number>>,
): ReadonlyMap<string, number> {
  if (source instanceof Map) {
    return source as ReadonlyMap<string, number>;
  }
  return new Map(Object.entries(source));
}

/**
 * Detects states whose landed current officeholders fell by strictly more than `minDropPercent`
 * (default 1%) and at least `minDropCount` (default 10) people compared to `previousByState`,
 * excluding any state marked with an expected turnover. When `termEndedDroppedByState` is
 * supplied, seats whose printed term has ended are counted apart from unexplained losses and only
 * unexplained losses are evaluated against the threshold. Runs strictly per state so national
 * growth never masks a single-state regression.
 */
export function detectStateHolderDrops(input: {
  readonly currentByState: ReadonlyMap<string, number> | Readonly<Record<string, number>>;
  readonly previousByState: ReadonlyMap<string, number> | Readonly<Record<string, number>> | null;
  readonly termEndedDroppedByState?:
    ReadonlyMap<string, number> | Readonly<Record<string, number>> | null;
  readonly expectedTurnoverStates?: ReadonlySet<string>;
  readonly excludedStates?: ReadonlySet<string>;
  readonly minDropPercent?: number;
  readonly minDropCount?: number;
  readonly strictMinCount?: boolean;
}): readonly StateHolderDrop[] {
  if (input.previousByState === null) return [];
  const minPercent = input.minDropPercent ?? STATE_HOLDER_DROP_MIN_PERCENT;
  const minCount = input.minDropCount ?? STATE_HOLDER_DROP_MIN_COUNT;
  const strictMinCount = input.strictMinCount ?? false;
  const currentEntries = toCountMap(input.currentByState);
  const previousEntries = toCountMap(input.previousByState);
  const termEndedEntries =
    input.termEndedDroppedByState != null ? toCountMap(input.termEndedDroppedByState) : null;

  const drops: StateHolderDrop[] = [];
  for (const [state, previous] of previousEntries) {
    if (previous <= 0) continue;
    if (input.expectedTurnoverStates?.has(state) === true) continue;
    if (input.excludedStates?.has(state) === true) continue;
    const current = currentEntries.get(state) ?? 0;
    const dropped = previous - current;
    if (dropped <= 0) continue;
    const termEndedDropped =
      termEndedEntries === null
        ? 0
        : Math.min(dropped, Math.max(0, termEndedEntries.get(state) ?? 0));
    const unexplainedDropped = Math.max(0, dropped - termEndedDropped);
    if (strictMinCount ? unexplainedDropped <= minCount : unexplainedDropped < minCount) continue;
    if (unexplainedDropped * 100 <= previous * minPercent) continue;
    const dropPercent = Math.round((dropped / previous) * 10_000) / 100;
    const unexplainedDropPercent = Math.round((unexplainedDropped / previous) * 10_000) / 100;
    drops.push({
      state,
      previous,
      current,
      dropped,
      drop_percent: dropPercent,
      ...(termEndedEntries === null
        ? {}
        : {
            term_ended_dropped: termEndedDropped,
            unexplained_dropped: unexplainedDropped,
            unexplained_drop_percent: unexplainedDropPercent,
          }),
    });
  }
  return drops.sort(
    (a, b) =>
      (b.unexplained_dropped ?? b.dropped) - (a.unexplained_dropped ?? a.dropped) ||
      byteOrder(a.state, b.state),
  );
}

/**
 * Detects states whose landed current officeholders fell by strictly more than
 * `STATE_HOLDER_DROP_ALARM_PERCENT` (5% by default) and at least `minDropCount` (default 10)
 * holders compared to the previous accepted edition.
 */
export function detectStateHolderDropAlarms(input: {
  readonly currentByState: ReadonlyMap<string, number> | Readonly<Record<string, number>>;
  readonly previousByState: ReadonlyMap<string, number> | Readonly<Record<string, number>> | null;
  readonly termEndedDroppedByState?:
    ReadonlyMap<string, number> | Readonly<Record<string, number>> | null;
  readonly expectedTurnoverStates?: ReadonlySet<string>;
  readonly excludedStates?: ReadonlySet<string>;
  readonly minDropPercent?: number;
  readonly minDropCount?: number;
  readonly strictMinCount?: boolean;
}): readonly StateHolderDrop[] {
  return detectStateHolderDrops({
    ...input,
    minDropPercent: input.minDropPercent ?? STATE_HOLDER_DROP_ALARM_PERCENT,
  });
}

/**
 * True when automatic per-state fallback on unexplained holder drops is active.
 * Warn-only through January (when many elected terms rightly turn over), switching on February 1.
 */
export function holderDropFallbackActive(today: string): boolean {
  const year = Number(today.slice(0, 4));
  const month = Number(today.slice(5, 7));
  if (!Number.isInteger(year) || !Number.isInteger(month)) return false;
  return year >= 2027 && month >= 2;
}

export type UnexplainedHolderDropFallbackPlan = {
  readonly active: boolean;
  readonly drops: readonly StateHolderDrop[];
  readonly termEndedDroppedByState: ReadonlyMap<string, number>;
  readonly fallbackStates: ReadonlyMap<string, readonly string[]>;
};

/**
 * Evaluates each state's fresh current officeholders against the previous accepted edition,
 * counting seats whose printed `term_end < today` separately from unexplained losses.
 * When `active` is true and a state has an unexplained loss of strictly more than 5% and strictly
 * more than 10 named seats (and is not in `expectedTurnoverStates`), marks that state for
 * per-state fallback.
 */
export function detectUnexplainedHolderDropFallbacks(input: {
  readonly states: readonly Pick<BundleStateFunnelInput, 'state' | 'officeholders'>[];
  readonly previousHolders: PreviousStateHolderCountsResult | null;
  readonly today: string;
  readonly expectedTurnoverStates?: ReadonlySet<string>;
  readonly enforceFallback?: boolean;
}): UnexplainedHolderDropFallbackPlan {
  const active = input.enforceFallback ?? holderDropFallbackActive(input.today);
  const termEndedDroppedByState = new Map<string, number>();
  if (input.previousHolders === null || input.previousHolders.status !== 'ok') {
    return { active, drops: [], termEndedDroppedByState, fallbackStates: new Map() };
  }

  const currentByState = new Map<string, number>();
  for (const entry of input.states) {
    const currentKeys = new Set<string>();
    for (const holder of entry.officeholders) {
      if (holder.until !== null) continue;
      currentKeys.add(`${holder.office_key}|${holder.person_key}`);
    }
    currentByState.set(entry.state, currentKeys.size);

    const prevEndedKeys = input.previousHolders.termEndedKeysByState?.get(entry.state);
    if (prevEndedKeys !== undefined && prevEndedKeys.size > 0) {
      let endedAbsent = 0;
      for (const key of prevEndedKeys) {
        if (!currentKeys.has(key)) endedAbsent += 1;
      }
      termEndedDroppedByState.set(entry.state, endedAbsent);
    } else {
      const prevEndedCount = input.previousHolders.termEndedByState?.get(entry.state) ?? 0;
      if (prevEndedCount > 0) {
        termEndedDroppedByState.set(entry.state, prevEndedCount);
      }
    }
  }

  const drops = detectStateHolderDropAlarms({
    currentByState,
    previousByState: input.previousHolders.counts,
    termEndedDroppedByState,
    ...(input.expectedTurnoverStates !== undefined
      ? { expectedTurnoverStates: input.expectedTurnoverStates }
      : {}),
    minDropPercent: STATE_HOLDER_DROP_ALARM_PERCENT,
    minDropCount: STATE_HOLDER_DROP_MIN_COUNT,
    strictMinCount: true,
  });

  const fallbackStates = new Map<string, readonly string[]>();
  if (active) {
    for (const drop of drops) {
      fallbackStates.set(drop.state, [`holder_drop:${drop.state}`]);
    }
  }
  return { active, drops, termEndedDroppedByState, fallbackStates };
}

/**
 * Builds structured alarm checks for states exceeding the overnight holder drop
 * alarm threshold (>5% drop vs. the previous accepted edition).
 */
export function stateHolderDropAlarmChecks(
  summary: Pick<BundleDirectoryFunnelSummary, 'stateDropAlarms' | 'baselineVersion'>,
  opts: { readonly failUnresolved?: boolean } = {},
): readonly StateHolderDropAlarmCheck[] {
  const passed = !(opts.failUnresolved ?? false);
  return summary.stateDropAlarms.map((drop) => ({
    name: `state_holder_drop_alarm:${drop.state}`,
    passed,
    detail: [
      passed ? 'warning' : 'failed',
      `previous=${String(drop.previous)}`,
      `current=${String(drop.current)}`,
      `dropped=${String(drop.dropped)}`,
      `drop_percent=${String(drop.drop_percent)}`,
      ...(drop.term_ended_dropped !== undefined
        ? [`term_ended_dropped=${String(drop.term_ended_dropped)}`]
        : []),
      ...(drop.unexplained_dropped !== undefined
        ? [`unexplained_dropped=${String(drop.unexplained_dropped)}`]
        : []),
      ...(summary.baselineVersion !== null ? [`baseline_version=${summary.baselineVersion}`] : []),
    ].join(' '),
  }));
}

function dominantDirectoryReason(row: BundleDirectoryFunnelRow): string | null {
  let bestReason: string | null = null;
  let bestCount = 0;
  for (const [reason, count] of [
    ...Object.entries(row.loss_reasons),
    ...Object.entries(row.dropped_in_bundle),
  ]) {
    if (count <= 0) continue;
    if (
      count > bestCount ||
      (count === bestCount && bestReason !== null && byteOrder(reason, bestReason) < 0)
    ) {
      bestReason = reason;
      bestCount = count;
    }
  }
  if (bestReason !== null) return bestReason;
  if (row.status === 'failed') return row.raw_outcome ?? 'failed';
  if (row.rows_read === 0) return 'zero_rows';
  return null;
}

/**
 * Detects active directory readers that returned 0 rows, returned named people but placed 0 of
 * them in the bundle, or dropped more than `outOfScopeAlarmCount` (default 100) rows as
 * `directory_out_of_scope`. Intentionally gated, dormant, or unrun readers (`not_due`, `skipped`,
 * or listed in `dormantDirectories`) and evidence-only readers with `holders_read === 0` are
 * excluded so they never fire spurious alarms.
 */
export function detectDirectoryReaderAlarms(
  rows: readonly BundleDirectoryFunnelRow[],
  opts: {
    readonly dormantDirectories?: ReadonlySet<string>;
    readonly outOfScopeAlarmCount?: number;
  } = {},
): readonly DirectoryReaderAlarm[] {
  const outOfScopeLimit = opts.outOfScopeAlarmCount ?? DIRECTORY_OUT_OF_SCOPE_ALARM_COUNT;
  const alarms: DirectoryReaderAlarm[] = [];
  for (const row of rows) {
    if (row.status === 'not_due' || row.status === 'skipped') continue;
    if (opts.dormantDirectories?.has(row.directory) === true) continue;

    const namesRead = row.holders_read ?? row.rows_read;
    const outOfScope = row.loss_reasons.directory_out_of_scope ?? 0;

    let kind: DirectoryReaderAlarmKind | null = null;
    if (row.rows_read === 0) {
      kind = 'zero_rows';
    } else if (namesRead > 0 && row.people_landed === 0) {
      kind = 'zero_placement';
    } else if (outOfScope > outOfScopeLimit) {
      kind = 'high_out_of_scope';
    }
    if (kind === null) continue;

    alarms.push({
      directory: row.directory,
      state: row.state,
      kind,
      status: row.status,
      outcome: row.raw_outcome ?? row.status,
      rows_read: row.rows_read,
      names_read: namesRead,
      rows_matched: row.rows_matched,
      people_seated: row.people_seated,
      people_landed: row.people_landed,
      main_reason:
        kind === 'high_out_of_scope' ? 'directory_out_of_scope' : dominantDirectoryReason(row),
      last_good_read_on: row.last_good_read_on ?? null,
    });
  }
  return alarms.sort((a, b) => byteOrder(a.state, b.state) || byteOrder(a.directory, b.directory));
}

/** Formats one concise, zero-PII summary line for a directory reader alarm. */
export function formatDirectoryReaderAlarmLine(alarm: DirectoryReaderAlarm): string {
  return [
    alarm.state,
    alarm.directory,
    alarm.kind,
    `outcome=${alarm.outcome}`,
    `rows=${String(alarm.rows_read)}`,
    `names=${String(alarm.names_read)}`,
    `placed=${String(alarm.people_landed)}`,
    `reason=${alarm.main_reason ?? 'none'}`,
    `last_good=${alarm.last_good_read_on ?? 'never'}`,
  ].join(' ');
}

/**
 * Builds a single non-blocking manifest check summarizing zero-row, zero-placement, and
 * high-out-of-scope directory reader alarms. Returns an empty array when no reader is alarmed.
 */
export function directoryReaderAlarmChecks(
  summary: Pick<BundleDirectoryFunnelSummary, 'readerAlarms'>,
): readonly DirectoryReaderAlarmCheck[] {
  if (summary.readerAlarms.length === 0) return [];
  let zeroRows = 0;
  let zeroPlacement = 0;
  let highOutOfScope = 0;
  for (const alarm of summary.readerAlarms) {
    if (alarm.kind === 'zero_rows') zeroRows += 1;
    else if (alarm.kind === 'zero_placement') zeroPlacement += 1;
    else highOutOfScope += 1;
  }
  const readers = summary.readerAlarms.map(
    (alarm) => `${alarm.state}:${alarm.directory}(${alarm.kind})`,
  );
  const detail = [
    'warning',
    `total=${String(summary.readerAlarms.length)}`,
    `zero_rows=${String(zeroRows)}`,
    `zero_placement=${String(zeroPlacement)}`,
    `high_out_of_scope=${String(highOutOfScope)}`,
    `readers=${readers.join(',')}`,
  ]
    .join(' ')
    .slice(0, 2000);
  return [
    {
      name: 'directory_reader_alarms',
      passed: true as const,
      detail,
    },
  ];
}

export type BundleStateFunnelInput = {
  readonly state: string;
  readonly offices: readonly Pick<BOffice, 'source_key'>[];
  readonly officeholders: readonly Pick<BOfficeholder, 'office_key' | 'person_key' | 'until'>[];
  readonly directoryFunnel?: readonly DirectoryFunnelRow[];
};

/**
 * Computes the complete post-bundle directory funnel summary and per-state drop alerts across all
 * finalized states of a bundle.
 */
export function summarizeBundleDirectoryFunnel(input: {
  readonly states: readonly BundleStateFunnelInput[];
  readonly rampDroppedOffices?: ReadonlySet<string>;
  readonly previousHolders?: PreviousStateHolderCountsResult | null;
  readonly previousHoldersByState?:
    ReadonlyMap<string, number> | Readonly<Record<string, number>> | null;
  readonly termEndedDroppedByState?:
    ReadonlyMap<string, number> | Readonly<Record<string, number>> | null;
  readonly expectedTurnoverStates?: ReadonlySet<string>;
  readonly excludedStates?: ReadonlySet<string>;
  readonly dormantDirectories?: ReadonlySet<string>;
  readonly outOfScopeAlarmCount?: number;
  readonly minDropPercent?: number;
  readonly minDropCount?: number;
  readonly alarmDropPercent?: number;
  readonly alarmDropMinCount?: number;
}): BundleDirectoryFunnelSummary {
  const reconciled: BundleDirectoryFunnelRow[] = [];
  const currentHoldersByState: Record<string, number> = {};

  for (const stateEntry of [...input.states].sort((a, b) => byteOrder(a.state, b.state))) {
    const distinctCurrent = new Set<string>();
    for (const holder of stateEntry.officeholders) {
      if (holder.until !== null) continue;
      distinctCurrent.add(`${holder.office_key}|${holder.person_key}`);
    }
    currentHoldersByState[stateEntry.state] = distinctCurrent.size;

    const funnelRows = stateEntry.directoryFunnel ?? [];
    if (funnelRows.length > 0) {
      reconciled.push(
        ...reconcileBundleDirectoryFunnel({
          rows: funnelRows,
          finalOffices: stateEntry.offices,
          finalOfficeholders: stateEntry.officeholders,
          ...(input.rampDroppedOffices !== undefined
            ? { rampDroppedOffices: input.rampDroppedOffices }
            : {}),
        }),
      );
    }
  }

  let zeroRowDirectories = 0;
  let zeroPlacementDirectories = 0;
  let failedDirectories = 0;
  let rowsRead = 0;
  let rowsMatched = 0;
  let peopleSeated = 0;
  let soleSource = 0;
  let confirmedSource = 0;
  let peopleLanded = 0;
  let droppedInBundle = 0;

  for (const row of reconciled) {
    if (row.rows_read === 0) zeroRowDirectories += 1;
    const namesRead = row.holders_read ?? row.rows_read;
    if (
      row.status !== 'not_due' &&
      row.status !== 'skipped' &&
      row.rows_read > 0 &&
      namesRead > 0 &&
      row.people_landed === 0
    ) {
      zeroPlacementDirectories += 1;
    }
    if (row.status === 'failed') failedDirectories += 1;
    rowsRead += row.rows_read;
    rowsMatched += row.rows_matched;
    peopleSeated += row.people_seated;
    soleSource += row.sole_source;
    confirmedSource += row.confirmed_source;
    peopleLanded += row.people_landed;
    for (const count of Object.values(row.dropped_in_bundle)) {
      droppedInBundle += count;
    }
  }

  const readerAlarms = detectDirectoryReaderAlarms(reconciled, {
    ...(input.dormantDirectories !== undefined
      ? { dormantDirectories: input.dormantDirectories }
      : {}),
    ...(input.outOfScopeAlarmCount !== undefined
      ? { outOfScopeAlarmCount: input.outOfScopeAlarmCount }
      : {}),
  });

  let previousByState: ReadonlyMap<string, number> | Readonly<Record<string, number>> | null = null;
  let baselineVersion: string | null = null;
  let comparisonUnavailableReason: PreviousStateHolderUnavailableReason | null = null;

  if (input.previousHolders !== undefined) {
    if (input.previousHolders === null) {
      comparisonUnavailableReason = 'missing';
    } else if (input.previousHolders.status === 'ok') {
      previousByState = input.previousHolders.counts;
      baselineVersion = input.previousHolders.version;
    } else {
      comparisonUnavailableReason = input.previousHolders.reason;
      baselineVersion = input.previousHolders.version ?? null;
    }
  } else if (input.previousHoldersByState !== undefined) {
    previousByState = input.previousHoldersByState;
  }

  const stateDrops = detectStateHolderDrops({
    currentByState: currentHoldersByState,
    previousByState,
    ...(input.termEndedDroppedByState !== undefined
      ? { termEndedDroppedByState: input.termEndedDroppedByState }
      : {}),
    ...(input.expectedTurnoverStates !== undefined
      ? { expectedTurnoverStates: input.expectedTurnoverStates }
      : {}),
    ...(input.excludedStates !== undefined ? { excludedStates: input.excludedStates } : {}),
    ...(input.minDropPercent !== undefined ? { minDropPercent: input.minDropPercent } : {}),
    ...(input.minDropCount !== undefined ? { minDropCount: input.minDropCount } : {}),
  });
  const stateDropAlarms = detectStateHolderDropAlarms({
    currentByState: currentHoldersByState,
    previousByState,
    ...(input.termEndedDroppedByState !== undefined
      ? { termEndedDroppedByState: input.termEndedDroppedByState }
      : {}),
    ...(input.expectedTurnoverStates !== undefined
      ? { expectedTurnoverStates: input.expectedTurnoverStates }
      : {}),
    ...(input.excludedStates !== undefined ? { excludedStates: input.excludedStates } : {}),
    ...(input.alarmDropPercent !== undefined ? { minDropPercent: input.alarmDropPercent } : {}),
    ...(input.alarmDropMinCount !== undefined
      ? { minDropCount: input.alarmDropMinCount }
      : input.minDropCount !== undefined
        ? { minDropCount: input.minDropCount }
        : {}),
  });

  return {
    directories: reconciled,
    totals: {
      directories: reconciled.length,
      zero_row_directories: zeroRowDirectories,
      zero_placement_directories: zeroPlacementDirectories,
      alarmed_directories: readerAlarms.length,
      failed_directories: failedDirectories,
      rows_read: rowsRead,
      rows_matched: rowsMatched,
      people_seated: peopleSeated,
      sole_source: soleSource,
      confirmed_source: confirmedSource,
      people_landed: peopleLanded,
      dropped_in_bundle: droppedInBundle,
    },
    currentHoldersByState,
    stateDrops,
    stateDropAlarms,
    readerAlarms,
    baselineVersion,
    comparisonUnavailableReason,
  };
}

/** Emits strictly counts-only structured logs for the post-bundle directory funnel and state drops. */
export function emitBundleDirectoryFunnelLogs(
  log: Pick<RunContext['log'], 'info' | 'warn'>,
  summary: BundleDirectoryFunnelSummary,
): void {
  if (summary.directories.length > 0) {
    log.info('bundle.directory_funnel', {
      totals: summary.totals,
      directories: summary.directories,
      ...(summary.baselineVersion !== null ? { baseline_version: summary.baselineVersion } : {}),
    });
  }
  for (const alarm of summary.readerAlarms) {
    log.warn('bundle.directory_reader_alarm', {
      reader: alarm.directory,
      state: alarm.state,
      kind: alarm.kind,
      status: alarm.status,
      outcome: alarm.outcome,
      rows_read: alarm.rows_read,
      names_read: alarm.names_read,
      rows_matched: alarm.rows_matched,
      people_seated: alarm.people_seated,
      people_landed: alarm.people_landed,
      main_reason: alarm.main_reason,
      last_good_read_on: alarm.last_good_read_on,
      summary: formatDirectoryReaderAlarmLine(alarm),
      ...(summary.baselineVersion !== null ? { baseline_version: summary.baselineVersion } : {}),
    });
  }
  if (summary.comparisonUnavailableReason !== null) {
    log.warn('bundle.state_holder_comparison_unavailable', {
      reason: summary.comparisonUnavailableReason,
      ...(summary.baselineVersion !== null ? { version: summary.baselineVersion } : {}),
    });
  } else if (summary.baselineVersion !== null) {
    log.info('bundle.state_holder_comparison', {
      baseline_version: summary.baselineVersion,
      states_compared: Object.keys(summary.currentHoldersByState).length,
      drops: summary.stateDrops.length,
    });
  }
  for (const drop of summary.stateDrops) {
    log.warn('bundle.state_holder_drop', {
      state: drop.state,
      previous: drop.previous,
      current: drop.current,
      dropped: drop.dropped,
      drop_percent: drop.drop_percent,
      ...(summary.baselineVersion !== null ? { baseline_version: summary.baselineVersion } : {}),
    });
  }
  for (const drop of summary.stateDropAlarms) {
    log.warn('bundle.state_holder_drop_alarm', {
      state: drop.state,
      previous: drop.previous,
      current: drop.current,
      dropped: drop.dropped,
      drop_percent: drop.drop_percent,
      threshold_percent: STATE_HOLDER_DROP_ALARM_PERCENT,
      ...(summary.baselineVersion !== null ? { baseline_version: summary.baselineVersion } : {}),
    });
  }
}

const PublishedJurisdictionSchema = z.looseObject({
  source_key: z.string(),
  state: z.string().nullable(),
});

const PublishedOfficeStateSchema = z.looseObject({
  source_key: z.string(),
  jurisdiction_key: z.string(),
  office_type_id: z.string().optional(),
  seats: z.number().optional(),
  placeholder: z.boolean().optional(),
});

const PublishedHolderStateSchema = z.looseObject({
  office_key: z.string(),
  person_key: z.string(),
  until: z.string().nullable(),
  term_end: z.string().nullable().optional(),
  term_ended_on: z.string().nullable().optional(),
});

/**
 * Reads per-state current officeholder counts from the accepted full bundle reported by
 * `currentLoads`, never from an unaccepted published pointer. When `today` is supplied, also
 * records which active holders in that baseline have a printed `term_end < today` so planned
 * term-end turnover is counted separately from unexplained holder losses. Returns an explicit
 * unavailable reason whenever a comparison cannot be made so callers can log why.
 */
export async function previousStateHolderCounts(
  ctx: Pick<RunContext, 'bucket'>,
  opts: {
    readonly loads?: LoadStatusResult | null;
    readonly clock?: () => Date;
    readonly today?: string;
    readonly includeLocalMayorKeys?: boolean;
  } = {},
): Promise<PreviousStateHolderCountsResult> {
  let activeVersion: string | undefined;
  try {
    const loads =
      opts.loads !== undefined ? opts.loads : await currentLoads(ctx.bucket, opts.clock);
    if (loads === null) {
      return { status: 'unavailable', reason: 'missing' };
    }
    if (loads.status !== 'ok') {
      return { status: 'unavailable', reason: loads.status };
    }
    const active = loads.report.loads.find((row) => row.kind === 'full')?.active;
    if (!active || active.version === '') {
      return { status: 'unavailable', reason: 'no_accepted_full' };
    }
    activeVersion = active.version;

    const manifest = await ctx.bucket.getJson(
      bucketKeys.bundleFile(active.version, MANIFEST_FILE),
      BundleManifestSchema,
    );
    if (manifest === null) {
      return { status: 'unavailable', reason: 'manifest_missing', version: active.version };
    }

    const jurisdictionFiles = manifest.files.filter((f) => f.name === 'jurisdictions');
    const officeFiles = manifest.files.filter((f) => f.name === 'offices');
    const holderFiles = manifest.files.filter((f) => f.name === 'officeholders');
    if (jurisdictionFiles.length === 0 || officeFiles.length === 0 || holderFiles.length === 0) {
      return { status: 'unavailable', reason: 'files_missing', version: manifest.version };
    }

    const readVerified = async (entry: BundleManifestSchemaType): Promise<Uint8Array | null> => {
      const bytes = await ctx.bucket.getBytes(bucketKeys.bundleFile(manifest.version, entry.path));
      if (bytes === null || createHash('sha256').update(bytes).digest('hex') !== entry.sha256) {
        return null;
      }
      return bytes;
    };

    const jurisdictionState = new Map<string, string>();
    for (const entry of jurisdictionFiles) {
      const bytes = await readVerified(entry);
      if (bytes === null) {
        return { status: 'unavailable', reason: 'file_unverified', version: manifest.version };
      }
      for await (const row of readNdjsonGz(
        Readable.from([Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)]),
        PublishedJurisdictionSchema,
      )) {
        if (row.state !== null && /^[A-Z]{2}$/.test(row.state)) {
          jurisdictionState.set(row.source_key, row.state);
        }
      }
    }

    const officeState = new Map<string, string>();
    const mayorOffices = opts.includeLocalMayorKeys ? new Set<string>() : null;
    for (const entry of officeFiles) {
      const bytes = await readVerified(entry);
      if (bytes === null) {
        return { status: 'unavailable', reason: 'file_unverified', version: manifest.version };
      }
      for await (const row of readNdjsonGz(
        Readable.from([Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)]),
        PublishedOfficeStateSchema,
      )) {
        const state = jurisdictionState.get(row.jurisdiction_key);
        if (state !== undefined) officeState.set(row.source_key, state);
        if (
          mayorOffices !== null &&
          row.office_type_id === 'mayor' &&
          (row.seats === undefined || row.seats === 1) &&
          row.placeholder !== true
        ) {
          mayorOffices.add(row.source_key);
        }
      }
    }
    jurisdictionState.clear();

    const distinctByState = new Map<string, Set<string>>();
    const termEndedKeysByState = new Map<string, Set<string>>();
    const activeLocalMayorKeys = opts.includeLocalMayorKeys ? new Set<string>() : null;
    const today = opts.today;
    for (const entry of holderFiles) {
      const bytes = await readVerified(entry);
      if (bytes === null) {
        return { status: 'unavailable', reason: 'file_unverified', version: manifest.version };
      }
      for await (const row of readNdjsonGz(
        Readable.from([Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)]),
        PublishedHolderStateSchema,
      )) {
        if (row.until !== null) continue;
        const state = officeState.get(row.office_key);
        if (state === undefined) continue;
        const holderKey = `${row.office_key}|${row.person_key}`;
        const set = distinctByState.get(state) ?? new Set<string>();
        set.add(holderKey);
        distinctByState.set(state, set);
        if (
          activeLocalMayorKeys !== null &&
          mayorOffices !== null &&
          mayorOffices.has(row.office_key) &&
          (row.person_key.startsWith('wikidata:') ||
            row.person_key.startsWith('legistar:') ||
            row.person_key.startsWith('roster:') ||
            row.person_key.startsWith('result:'))
        ) {
          activeLocalMayorKeys.add(holderKey);
        }
        if (today !== undefined) {
          const termEnd = row.term_end ?? null;
          const endedOn = row.term_ended_on ?? null;
          if ((termEnd !== null && termEnd < today) || (endedOn !== null && endedOn < today)) {
            const endedSet = termEndedKeysByState.get(state) ?? new Set<string>();
            endedSet.add(holderKey);
            termEndedKeysByState.set(state, endedSet);
          }
        }
      }
    }
    officeState.clear();
    mayorOffices?.clear();

    const counts = new Map<string, number>();
    for (const [state, set] of distinctByState) {
      counts.set(state, set.size);
    }
    distinctByState.clear();
    const termEndedByState = new Map<string, number>();
    for (const [state, set] of termEndedKeysByState) {
      termEndedByState.set(state, set.size);
    }
    return {
      status: 'ok',
      version: manifest.version,
      counts,
      ...(today !== undefined ? { termEndedByState, termEndedKeysByState } : {}),
      ...(activeLocalMayorKeys !== null ? { activeLocalMayorKeys } : {}),
    };
  } catch {
    return {
      status: 'unavailable',
      reason: 'read_error',
      ...(activeVersion !== undefined ? { version: activeVersion } : {}),
    };
  }
}

type BundleManifestSchemaType = z.infer<typeof BundleManifestSchema>['files'][number];

// ---------------------------------------------------------------------------------------------
// Nightly per-list directory funnel, expected-loss filtering, 2-night work-order alarm,
// silent-host reporting, and 1-seat conflicting-name diagnostics (strictly zero PII).

export type NightlyDirectoryReasonTitleLoss = {
  readonly reason: string;
  readonly title: string;
  readonly count: number;
};

/** One structured nightly summary line per directory list emitted after judicial placement steps. */
export type NightlyDirectoryLine = {
  readonly directory: string;
  readonly state: string;
  readonly names: number;
  readonly placed: number;
  readonly held: number;
  readonly waiting_for_first_day: number;
  readonly losses_by_reason_title: readonly NightlyDirectoryReasonTitleLoss[];
  readonly expected_lost: number;
  readonly unexpected_lost: number;
  readonly qualifies_for_alarm: boolean;
};

/** Non-answering directory list keeping a prior cached copy with expiry tracking. */
export type SilentDirectoryHost = {
  readonly directory: string;
  readonly state: string;
  readonly host: string;
  readonly last_read_on: string;
  readonly cached_rows: number;
  readonly age_days: number;
  readonly days_until_expiry: number;
  readonly expiring_soon: boolean;
};

/** Single-seat office held because two lists report conflicting holders, showing both first days. */
export type SingleSeatConflictSummary = {
  readonly office_key: string;
  readonly state: string;
  readonly source_lists: readonly string[];
  readonly first_days: readonly (string | null)[];
  readonly held_count: number;
};

/** Work order triggered only after 2 consecutive nights of qualifying unexpected directory losses. */
export type DirectoryLossWorkOrder = {
  readonly directory: string;
  readonly state: string;
  readonly consecutive_nights: number;
  readonly names: number;
  readonly unexpected_lost: number;
  readonly top_losses: readonly NightlyDirectoryReasonTitleLoss[];
};

/**
 * Returns true when a `(directory, title, reason)` loss matches an entry in
 * `data/expected-directory-losses.yaml` (case-insensitive, supporting `*` wildcards).
 */
export function isExpectedDirectoryLoss(
  directory: string,
  title: string,
  reason: string,
  expectedLosses: readonly ExpectedDirectoryLossEntry[],
): boolean {
  const dirLow = directory.trim().toLowerCase();
  const titleLow = title.trim().toLowerCase();
  const reasonLow = reason.trim().toLowerCase();
  return expectedLosses.some((entry) => {
    if (entry.list.trim().toLowerCase() !== dirLow) return false;
    const entryReason = entry.reason.trim().toLowerCase();
    if (entryReason !== '*' && entryReason !== reasonLow) return false;
    const entryTitle = entry.title.trim().toLowerCase();
    return entryTitle === '*' || entryTitle === titleLow;
  });
}

/**
 * Returns true when a directory list qualifies on a single night for a loss alarm:
 * `unexpected_lost >= 25`, OR `unexpected_lost >= 10` when that is at least 1/3 of `names`.
 */
export function qualifiesForDirectoryLossAlarm(
  line: Pick<NightlyDirectoryLine, 'names' | 'unexpected_lost'>,
): boolean {
  if (line.unexpected_lost >= DIRECTORY_WORK_ORDER_MIN_LOST) return true;
  return (
    line.unexpected_lost >= DIRECTORY_WORK_ORDER_MIN_SHARE_LOST &&
    line.names > 0 &&
    line.unexpected_lost * 3 >= line.names
  );
}

export type NightlyDirectoryListInput = {
  readonly directory: string;
  readonly state: string;
  /** Total named holder rows read for this list (including rows without a matched unit). */
  readonly names: number;
  /** Total people placed from this list after local AND judicial steps. */
  readonly placed: number;
  /** People held (over-seat, conflict, or turnover hold). */
  readonly held: number;
  /** People waiting for their first day in office. */
  readonly waiting_for_first_day: number;
  /** Losses grouped by `(reason, title)`, including rows without a matched unit. */
  readonly losses_by_reason_title: readonly NightlyDirectoryReasonTitleLoss[];
};

/**
 * Builds deterministic nightly per-list summary lines after judicial placement steps, separating
 * reviewed expected losses (`data/expected-directory-losses.yaml`) from unexpected losses.
 */
export function buildNightlyDirectoryLines(
  inputs: readonly NightlyDirectoryListInput[],
  expectedLosses: readonly ExpectedDirectoryLossEntry[],
): readonly NightlyDirectoryLine[] {
  return [...inputs]
    .sort((a, b) => byteOrder(a.state, b.state) || byteOrder(a.directory, b.directory))
    .map((item) => {
      let expectedLost = 0;
      let unexpectedLost = 0;
      const sortedLosses = [...item.losses_by_reason_title]
        .filter((loss) => loss.count > 0)
        .sort(
          (a, b) =>
            b.count - a.count || byteOrder(a.reason, b.reason) || byteOrder(a.title, b.title),
        );

      for (const loss of sortedLosses) {
        if (isExpectedDirectoryLoss(item.directory, loss.title, loss.reason, expectedLosses)) {
          expectedLost += loss.count;
        } else {
          unexpectedLost += loss.count;
        }
      }

      const qualifies = qualifiesForDirectoryLossAlarm({
        names: item.names,
        unexpected_lost: unexpectedLost,
      });

      return {
        directory: item.directory,
        state: item.state,
        names: item.names,
        placed: item.placed,
        held: item.held,
        waiting_for_first_day: item.waiting_for_first_day,
        losses_by_reason_title: sortedLosses,
        expected_lost: expectedLost,
        unexpected_lost: unexpectedLost,
        qualifies_for_alarm: qualifies,
      };
    });
}

/**
 * Evaluates tonight's nightly directory lines against the prior night's qualifying list keys
 * (or prior consecutive-night counts) and creates work orders ONLY for lists qualifying
 * 2 consecutive nights in a row.
 */
export function evaluateTwoNightDirectoryWorkOrders(
  tonight: readonly NightlyDirectoryLine[],
  priorQualifying: ReadonlySet<string> | ReadonlyMap<string, number>,
): {
  readonly qualifyingTonight: readonly NightlyDirectoryLine[];
  readonly nextStreakByDirectory: ReadonlyMap<string, number>;
  readonly workOrders: readonly DirectoryLossWorkOrder[];
} {
  const qualifyingTonight: NightlyDirectoryLine[] = [];
  const nextStreakByDirectory = new Map<string, number>();
  const workOrders: DirectoryLossWorkOrder[] = [];

  for (const line of tonight) {
    if (!line.qualifies_for_alarm) continue;
    qualifyingTonight.push(line);
    const priorCount: number =
      'get' in priorQualifying
        ? (priorQualifying.get(line.directory) ?? 0)
        : priorQualifying.has(line.directory)
          ? 1
          : 0;
    const streak = priorCount + 1;
    nextStreakByDirectory.set(line.directory, streak);
    if (streak >= DIRECTORY_WORK_ORDER_CONSECUTIVE_NIGHTS) {
      workOrders.push({
        directory: line.directory,
        state: line.state,
        consecutive_nights: streak,
        names: line.names,
        unexpected_lost: line.unexpected_lost,
        top_losses: line.losses_by_reason_title.slice(0, 5),
      });
    }
  }

  workOrders.sort(
    (a, b) =>
      b.unexpected_lost - a.unexpected_lost ||
      byteOrder(a.state, b.state) ||
      byteOrder(a.directory, b.directory),
  );

  return { qualifyingTonight, nextStreakByDirectory, workOrders };
}

/**
 * Computes expiry metadata for non-answering directory lists keeping a prior cached copy
 * (`last_read_on` vs `today`, 21-day expiry window).
 */
export function buildSilentDirectoryHost(input: {
  readonly directory: string;
  readonly state: string;
  readonly host: string;
  readonly lastReadOn: string;
  readonly cachedRows: number;
  readonly today: string;
  readonly keepDays?: number;
  readonly warnDays?: number;
}): SilentDirectoryHost {
  const keepDays = input.keepDays ?? SILENT_DIRECTORY_EXPIRY_DAYS;
  const warnDays = input.warnDays ?? SILENT_DIRECTORY_WARNING_DAYS;
  const rawAge = (Date.parse(input.today) - Date.parse(input.lastReadOn.slice(0, 10))) / 86_400_000;
  const ageDays = Number.isFinite(rawAge) ? Math.max(0, Math.floor(rawAge)) : 0;
  const daysUntilExpiry = Math.max(0, keepDays - ageDays);
  return {
    directory: input.directory,
    state: input.state,
    host: input.host,
    last_read_on: input.lastReadOn.slice(0, 10),
    cached_rows: input.cachedRows,
    age_days: ageDays,
    days_until_expiry: daysUntilExpiry,
    expiring_soon: daysUntilExpiry <= warnDays,
  };
}

/** Formats one structured, zero-PII nightly log line for a directory list. */
export function formatNightlyDirectoryLine(line: NightlyDirectoryLine): string {
  const lossSummary =
    line.losses_by_reason_title.length === 0
      ? 'none'
      : line.losses_by_reason_title
          .slice(0, 6)
          .map((l) => `${l.reason}:${l.title}=${String(l.count)}`)
          .join(';');
  return `directory_funnel list=${line.directory} state=${line.state} names=${String(line.names)} placed=${String(line.placed)} held=${String(line.held)} waiting_for_first_day=${String(line.waiting_for_first_day)} unexpected_lost=${String(line.unexpected_lost)} expected_lost=${String(line.expected_lost)} losses=[${lossSummary}]`;
}
