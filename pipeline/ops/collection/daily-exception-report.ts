// Nightly directory work-order execution, immediate safety stops, edition transition bridge,
// and daily exception report (strictly zero PII: counts, state codes, office families, reason
// tokens, and edition/source identifiers only).
import {
  IsoDateSchema,
  IsoInstantSchema,
  SafeUrlSchema,
  StateCodeSchema,
} from '@citizenrun/shared';
import { z } from 'zod';
import { BoardPageAlarmSchema } from '../../crawl/body-freshness-clock.ts';
import type { BoardPageAlarm } from '../../crawl/body-freshness-clock.ts';
import { FORM_EDITION_ALARM_REASONS } from '../../forms/edition-guard.ts';

export { BoardPageAlarmSchema };
export type { BoardPageAlarm };

/** Minimum unexpected lost rows to qualify a directory list on a single night. */
export const DIRECTORY_WORK_ORDER_MIN_LOST = 25;

/** Minimum unexpected lost rows when the loss is at least one third of total names read. */
export const DIRECTORY_WORK_ORDER_MIN_SHARE_LOST = 10;

/** Consecutive qualifying nights required before opening a loss repair work order. */
export const DIRECTORY_WORK_ORDER_CONSECUTIVE_NIGHTS = 2;

export const NIGHTLY_DIRECTORY_HISTORY_KEY = 'reports/collection/v2/nightly-directory-history.json';

export const DAILY_EXCEPTION_REPORT_KEY = 'reports/collection/v2/daily-exception-report.json';

const SafeTokenSchema = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,119}$/u);
const SafeLabelSchema = z.string().min(1).max(160);
const NonNegInt = z.int().nonnegative();

// ---------------------------------------------------------------------------------------------
// Zero-PII sanity check for rendered logs and exception summaries.

const EMAIL_RE = /\b[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}\b/u;
const PHONE_RE = /(?<!\d)(?:\(\d{3}\)|\d{3})[\s.-]\d{3}[\s.-]\d{4}(?!\d)/u;
const STREET_ADDRESS_RE =
  /\b\d{1,6}\s+(?:[A-Z][a-zA-Z0-9.'-]*\s+){1,4}(?:St|Street|Ave|Avenue|Rd|Road|Dr|Drive|Ln|Lane|Blvd|Way|Ct|Court|Pl|Place)\b/u;

/** True when a string appears to contain personal contact data (email, phone, or street address). */
export function containsContactPii(text: string): boolean {
  return EMAIL_RE.test(text) || PHONE_RE.test(text) || STREET_ADDRESS_RE.test(text);
}

// ---------------------------------------------------------------------------------------------
// 1. Nightly directory funnel history, shared-cause 2-night work orders, & immediate safety stop.

export const MaterialLossCauseSchema = z.enum([
  'input_changed',
  'code_regression',
  'both_input_and_code_changed',
  'unclassified',
]);
export type MaterialLossCause = z.infer<typeof MaterialLossCauseSchema>;

export const ReplayComparisonInputSchema = z.strictObject({
  directory: SafeTokenSchema,
  oldParserOnLastGood: NonNegInt,
  oldParserOnCurrent: NonNegInt,
  newParserOnLastGood: NonNegInt,
  newParserOnCurrent: NonNegInt,
});
export type ReplayComparisonInput = z.infer<typeof ReplayComparisonInputSchema>;

/**
 * Classifies whether a material directory loss came from an upstream input change or a parser
 * code regression by comparing the previous and new parser on the last good and current documents.
 */
export function classifyMaterialLossCause(replay: ReplayComparisonInput): MaterialLossCause {
  const inputChanged = replay.oldParserOnCurrent < replay.oldParserOnLastGood;
  const codeChanged = replay.newParserOnLastGood < replay.oldParserOnLastGood;
  if (inputChanged && codeChanged) return 'both_input_and_code_changed';
  if (codeChanged) return 'code_regression';
  if (inputChanged) return 'input_changed';
  if (replay.newParserOnCurrent < replay.oldParserOnCurrent) return 'code_regression';
  return 'unclassified';
}

export const NightlyDirectoryLossItemSchema = z.strictObject({
  reason: SafeTokenSchema,
  title: SafeLabelSchema,
  count: z.int().positive(),
});
export type NightlyDirectoryLossItem = z.infer<typeof NightlyDirectoryLossItemSchema>;

export const NightlyDirectoryObservationSchema = z.strictObject({
  directory: SafeTokenSchema,
  state: StateCodeSchema,
  reader: SafeTokenSchema,
  sharedCauseKey: SafeTokenSchema.optional(),
  names: NonNegInt,
  placed: NonNegInt,
  held: NonNegInt,
  waitingForFirstDay: NonNegInt,
  expectedLost: NonNegInt,
  unexpectedLost: NonNegInt,
  losses: z.array(NightlyDirectoryLossItemSchema).default([]),
});
export type NightlyDirectoryObservation = z.infer<typeof NightlyDirectoryObservationSchema>;

export const NightlyDirectoryNightRecordSchema = z.strictObject({
  day: IsoDateSchema,
  editionId: SafeTokenSchema,
  status: z.enum(['ok', 'partial', 'failed']),
  observations: z.array(NightlyDirectoryObservationSchema),
  qualifyingDirectories: z.array(SafeTokenSchema),
  unexpectedLostTotal: NonNegInt,
});
export type NightlyDirectoryNightRecord = z.infer<typeof NightlyDirectoryNightRecordSchema>;

export const NightlyDirectoryHistorySchema = z.strictObject({
  nights: z.array(NightlyDirectoryNightRecordSchema),
});
export type NightlyDirectoryHistory = z.infer<typeof NightlyDirectoryHistorySchema>;

export const ProvenWrongAssignmentReasonSchema = z.enum([
  'wrong_person_seated',
  'cross_state_contamination',
  'twin_body_mismatch',
  'declined_award_seated',
  'over_seat_fabrication',
  'conflict_hold_bypassed',
]);
export type ProvenWrongAssignmentReason = z.infer<typeof ProvenWrongAssignmentReasonSchema>;

export const ProvenWrongAssignmentSignalSchema = z.strictObject({
  signalId: SafeTokenSchema,
  reader: SafeTokenSchema,
  directory: SafeTokenSchema,
  state: StateCodeSchema,
  reason: ProvenWrongAssignmentReasonSchema,
  affectedSeats: z.int().positive(),
  detectedOn: IsoDateSchema,
  evidenceDigest: z.string().regex(/^[0-9a-f]{16,64}$/u),
});
export type ProvenWrongAssignmentSignal = z.infer<typeof ProvenWrongAssignmentSignalSchema>;

export const ImmediateSafetyStopSchema = z.strictObject({
  stopId: SafeTokenSchema,
  reader: SafeTokenSchema,
  directory: SafeTokenSchema,
  state: StateCodeSchema,
  reason: ProvenWrongAssignmentReasonSchema,
  affectedSeats: z.int().positive(),
  detectedOn: IsoDateSchema,
  evidenceDigest: z.string().regex(/^[0-9a-f]{16,64}$/u),
  waitNights: z.literal(0),
  immediateStop: z.literal(true),
  action: z.literal('halt_reader_and_retain_last_good'),
  requiresHumanReview: z.literal(true),
  autoApply: z.literal(false),
});
export type ImmediateSafetyStop = z.infer<typeof ImmediateSafetyStopSchema>;

export const SharedCauseDirectoryWorkOrderSchema = z.strictObject({
  workOrderId: SafeTokenSchema,
  sharedCauseKey: SafeTokenSchema,
  reader: SafeTokenSchema,
  primaryLossReason: SafeTokenSchema,
  causeClassification: MaterialLossCauseSchema,
  consecutiveNights: z.int().min(DIRECTORY_WORK_ORDER_CONSECUTIVE_NIGHTS),
  directories: z.array(SafeTokenSchema).min(1),
  states: z.array(StateCodeSchema).min(1),
  totalNames: NonNegInt,
  totalUnexpectedLost: z.int().positive(),
  topLosses: z.array(NightlyDirectoryLossItemSchema),
  requiresHumanReview: z.literal(true),
  autoApply: z.literal(false),
});
export type SharedCauseDirectoryWorkOrder = z.infer<typeof SharedCauseDirectoryWorkOrderSchema>;

export type NightlyDirectoryWorkOrderEvaluation = {
  readonly day: string;
  readonly editionId: string;
  readonly updatedHistory: NightlyDirectoryHistory;
  readonly qualifyingTonight: readonly NightlyDirectoryObservation[];
  readonly activeStreaks: Readonly<Record<string, number>>;
  readonly clearedDirectories: readonly string[];
  readonly workOrders: readonly SharedCauseDirectoryWorkOrder[];
  readonly immediateSafetyStops: readonly ImmediateSafetyStop[];
};

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

/**
 * True when a directory list qualifies on one night for a loss alarm:
 * `unexpectedLost >= 25`, OR `unexpectedLost >= 10` when that is at least 1/3 of `names`.
 */
export function qualifiesForDirectoryLossAlarm(
  obs: Pick<NightlyDirectoryObservation, 'names' | 'unexpectedLost'>,
): boolean {
  if (obs.unexpectedLost >= DIRECTORY_WORK_ORDER_MIN_LOST) return true;
  return (
    obs.unexpectedLost >= DIRECTORY_WORK_ORDER_MIN_SHARE_LOST &&
    obs.names > 0 &&
    obs.unexpectedLost * 3 >= obs.names
  );
}

/**
 * Builds a persisted nightly record (explicitly preserving successful zero-count nights so
 * cleared alarms and streak resets are durable across runs).
 */
export function buildNightlyDirectoryRecord(input: {
  readonly day: string;
  readonly editionId: string;
  readonly status?: 'ok' | 'partial' | 'failed';
  readonly observations: readonly NightlyDirectoryObservation[];
}): NightlyDirectoryNightRecord {
  const sortedObs = [...input.observations]
    .map((o) => NightlyDirectoryObservationSchema.parse(o))
    .sort((a, b) => byteOrder(a.state, b.state) || byteOrder(a.directory, b.directory));

  const qualifyingDirectories = sortedObs
    .filter((o) => qualifiesForDirectoryLossAlarm(o))
    .map((o) => o.directory);
  const unexpectedLostTotal = sortedObs.reduce((sum, o) => sum + o.unexpectedLost, 0);

  return NightlyDirectoryNightRecordSchema.parse({
    day: input.day,
    editionId: input.editionId,
    status: input.status ?? 'ok',
    observations: sortedObs,
    qualifyingDirectories,
    unexpectedLostTotal,
  });
}

/**
 * Persists a night into rolling history (replacing any existing entry for the same `day`),
 * explicitly storing successful zero-count nights.
 */
export function appendNightlyDirectoryHistory(
  history: NightlyDirectoryHistory,
  night: NightlyDirectoryNightRecord,
  maxDays = 30,
): NightlyDirectoryHistory {
  const byDay = new Map<string, NightlyDirectoryNightRecord>();
  for (const existing of history.nights) {
    byDay.set(existing.day, existing);
  }
  byDay.set(night.day, night);
  const sorted = [...byDay.values()]
    .sort((a, b) => byteOrder(a.day, b.day))
    .slice(-Math.max(1, maxDays));
  return NightlyDirectoryHistorySchema.parse({ nights: sorted });
}

function sharedCauseKeyOf(obs: NightlyDirectoryObservation): {
  readonly sharedCauseKey: string;
  readonly primaryLossReason: string;
} {
  const sortedLosses = [...obs.losses].sort(
    (a, b) => b.count - a.count || byteOrder(a.reason, b.reason) || byteOrder(a.title, b.title),
  );
  const primaryLossReason = sortedLosses[0]?.reason ?? 'unexpected_loss';
  const sharedCauseKey = obs.sharedCauseKey ?? `${obs.reader}:${primaryLossReason}`;
  return { sharedCauseKey, primaryLossReason };
}

/**
 * Evaluates proven wrong-assignment signals into immediate 0-night-wait safety stops.
 * Never waits two nights for a safety issue.
 */
export function evaluateImmediateSafetyStops(
  signals: readonly ProvenWrongAssignmentSignal[],
): readonly ImmediateSafetyStop[] {
  const dedup = new Map<string, ImmediateSafetyStop>();
  for (const raw of signals) {
    const signal = ProvenWrongAssignmentSignalSchema.parse(raw);
    const stopKey = `${signal.reader}|${signal.directory}|${signal.reason}`;
    if (dedup.has(stopKey)) continue;
    dedup.set(
      stopKey,
      ImmediateSafetyStopSchema.parse({
        stopId: `safety-stop:${signal.signalId}`,
        reader: signal.reader,
        directory: signal.directory,
        state: signal.state,
        reason: signal.reason,
        affectedSeats: signal.affectedSeats,
        detectedOn: signal.detectedOn,
        evidenceDigest: signal.evidenceDigest,
        waitNights: 0,
        immediateStop: true,
        action: 'halt_reader_and_retain_last_good',
        requiresHumanReview: true,
        autoApply: false,
      }),
    );
  }
  return [...dedup.values()].sort(
    (a, b) =>
      b.affectedSeats - a.affectedSeats ||
      byteOrder(a.state, b.state) ||
      byteOrder(a.reader, b.reader) ||
      byteOrder(a.directory, b.directory),
  );
}

/**
 * Production caller connecting persisted nightly directory funnel history (including successful
 * zero-count nights) to two-night shared-cause repair work orders and 0-night immediate safety
 * stops.
 */
export function evaluateNightlyDirectoryWorkOrders(input: {
  readonly history: NightlyDirectoryHistory;
  readonly tonight: {
    readonly day: string;
    readonly editionId: string;
    readonly status?: 'ok' | 'partial' | 'failed';
    readonly observations: readonly NightlyDirectoryObservation[];
  };
  readonly safetySignals?: readonly ProvenWrongAssignmentSignal[];
  readonly replayComparisons?: readonly ReplayComparisonInput[];
  readonly maxHistoryDays?: number;
}): NightlyDirectoryWorkOrderEvaluation {
  const tonightRecord = buildNightlyDirectoryRecord(input.tonight);
  const updatedHistory = appendNightlyDirectoryHistory(
    input.history,
    tonightRecord,
    input.maxHistoryDays ?? 30,
  );

  // Ordered chronological nights up to and including tonight.
  const chronological = updatedHistory.nights.filter((n) => n.day <= tonightRecord.day);
  const priorNight =
    chronological.length >= 2 ? chronological[chronological.length - 2] : undefined;

  const qualifyingTonightSet = new Set(tonightRecord.qualifyingDirectories);
  const qualifyingTonight = tonightRecord.observations.filter((o) =>
    qualifyingTonightSet.has(o.directory),
  );

  // Directories that qualified on the prior night and cleared cleanly tonight.
  const clearedDirectories: string[] = [];
  if (priorNight !== undefined && tonightRecord.status === 'ok') {
    for (const dir of priorNight.qualifyingDirectories) {
      if (!qualifyingTonightSet.has(dir)) {
        clearedDirectories.push(dir);
      }
    }
    clearedDirectories.sort(byteOrder);
  }

  // Compute exact consecutive-night streak ending on tonightRecord.day.
  // Any successful zero-count night or non-qualifying observation breaks the streak.
  const activeStreaks: Record<string, number> = {};
  for (const obs of qualifyingTonight) {
    let streak = 0;
    for (let idx = chronological.length - 1; idx >= 0; idx -= 1) {
      const night = chronological[idx];
      if (night === undefined) break;
      if (night.qualifyingDirectories.includes(obs.directory)) {
        streak += 1;
      } else {
        break;
      }
    }
    activeStreaks[obs.directory] = streak;
  }

  const replayByDir = new Map<string, MaterialLossCause>();
  for (const rawReplay of input.replayComparisons ?? []) {
    const replay = ReplayComparisonInputSchema.parse(rawReplay);
    replayByDir.set(replay.directory, classifyMaterialLossCause(replay));
  }

  // Group 2-night qualifying losses by shared cause so ONE repair work order opens per shared cause.
  type CauseBucket = {
    readonly sharedCauseKey: string;
    readonly reader: string;
    readonly primaryLossReason: string;
    maxConsecutiveNights: number;
    readonly directories: Set<string>;
    readonly states: Set<string>;
    totalNames: number;
    totalUnexpectedLost: number;
    readonly losses: Map<string, { reason: string; title: string; count: number }>;
    readonly causes: Set<MaterialLossCause>;
  };

  const buckets = new Map<string, CauseBucket>();
  for (const obs of qualifyingTonight) {
    const streak = activeStreaks[obs.directory] ?? 0;
    if (streak < DIRECTORY_WORK_ORDER_CONSECUTIVE_NIGHTS) continue;

    const { sharedCauseKey, primaryLossReason } = sharedCauseKeyOf(obs);
    let bucket = buckets.get(sharedCauseKey);
    if (bucket === undefined) {
      bucket = {
        sharedCauseKey,
        reader: obs.reader,
        primaryLossReason,
        maxConsecutiveNights: streak,
        directories: new Set<string>(),
        states: new Set<string>(),
        totalNames: 0,
        totalUnexpectedLost: 0,
        losses: new Map(),
        causes: new Set<MaterialLossCause>(),
      };
      buckets.set(sharedCauseKey, bucket);
    }
    if (streak > bucket.maxConsecutiveNights) bucket.maxConsecutiveNights = streak;
    bucket.directories.add(obs.directory);
    bucket.states.add(obs.state);
    bucket.totalNames += obs.names;
    bucket.totalUnexpectedLost += obs.unexpectedLost;
    const cause = replayByDir.get(obs.directory);
    if (cause !== undefined) bucket.causes.add(cause);
    for (const loss of obs.losses) {
      const k = `${loss.reason}|${loss.title}`;
      const existing = bucket.losses.get(k);
      if (existing === undefined) {
        bucket.losses.set(k, { ...loss });
      } else {
        existing.count += loss.count;
      }
    }
  }

  const workOrders: SharedCauseDirectoryWorkOrder[] = [];
  for (const bucket of buckets.values()) {
    let causeClassification: MaterialLossCause = 'unclassified';
    if (bucket.causes.has('both_input_and_code_changed')) {
      causeClassification = 'both_input_and_code_changed';
    } else if (bucket.causes.has('code_regression') && bucket.causes.has('input_changed')) {
      causeClassification = 'both_input_and_code_changed';
    } else if (bucket.causes.has('code_regression')) {
      causeClassification = 'code_regression';
    } else if (bucket.causes.has('input_changed')) {
      causeClassification = 'input_changed';
    }

    const topLosses = [...bucket.losses.values()]
      .sort(
        (a, b) => b.count - a.count || byteOrder(a.reason, b.reason) || byteOrder(a.title, b.title),
      )
      .slice(0, 5);

    workOrders.push(
      SharedCauseDirectoryWorkOrderSchema.parse({
        workOrderId: `wo:${tonightRecord.day}:${bucket.sharedCauseKey}`,
        sharedCauseKey: bucket.sharedCauseKey,
        reader: bucket.reader,
        primaryLossReason: bucket.primaryLossReason,
        causeClassification,
        consecutiveNights: bucket.maxConsecutiveNights,
        directories: [...bucket.directories].sort(byteOrder),
        states: [...bucket.states].sort(byteOrder),
        totalNames: bucket.totalNames,
        totalUnexpectedLost: bucket.totalUnexpectedLost,
        topLosses,
        requiresHumanReview: true,
        autoApply: false,
      }),
    );
  }

  workOrders.sort(
    (a, b) =>
      b.totalUnexpectedLost - a.totalUnexpectedLost ||
      byteOrder(a.sharedCauseKey, b.sharedCauseKey),
  );

  const immediateSafetyStops = evaluateImmediateSafetyStops(input.safetySignals ?? []);

  return {
    day: tonightRecord.day,
    editionId: tonightRecord.editionId,
    updatedHistory,
    qualifyingTonight,
    activeStreaks,
    clearedDirectories,
    workOrders,
    immediateSafetyStops,
  };
}

// ---------------------------------------------------------------------------------------------
// 2. Edition Transition Bridge (strict deduplication: 5 sources on 1 seat = 1; 1 person in 2 seats = 2).

export const SeatTransitionKindSchema = z.enum([
  'newly_named_existing_slot',
  'lost_name',
  'corrected_identity',
  'verified_replacement',
  'confirmed_vacancy',
  'added_elective_slot',
  'removed_duplicate',
  'unresolved_capacity',
  'new_candidate_stage_fact',
]);
export type SeatTransitionKind = z.infer<typeof SeatTransitionKindSchema>;

export const SeatTransitionObservationSchema = z.strictObject({
  /** Unique canonical slot key (or contest-stage key for candidate-stage facts). */
  seatKey: SafeTokenSchema,
  state: StateCodeSchema,
  officeFamily: SafeTokenSchema,
  kind: SeatTransitionKindSchema,
  /** Opaque non-PII person identifier when applicable; distinct seats for 1 person count separately. */
  personId: SafeTokenSchema.optional(),
  /** Source identifier credited or corroborating this observation. */
  sourceId: SafeTokenSchema,
});
export type SeatTransitionObservation = z.infer<typeof SeatTransitionObservationSchema>;

export const CoverageInventoryEntrySchema = z.strictObject({
  state: StateCodeSchema,
  officeFamily: SafeTokenSchema,
  totalOffices: NonNegInt,
  officesWithNames: NonNegInt,
  totalSizedSeats: NonNegInt,
  sizedSeatsNamed: NonNegInt,
});
export type CoverageInventoryEntry = z.infer<typeof CoverageInventoryEntrySchema>;

export const NetChangeSliceSchema = z.strictObject({
  key: SafeTokenSchema,
  newly_named_existing_slots: NonNegInt,
  lost_names: NonNegInt,
  net_name_gain: z.int(),
  corrected_identities: NonNegInt,
  verified_replacements: NonNegInt,
  confirmed_vacancies: NonNegInt,
  added_elective_slots: NonNegInt,
  removed_duplicates: NonNegInt,
  unresolved_capacity: NonNegInt,
  new_candidate_stage_facts: NonNegInt,
  offices_with_names: NonNegInt,
  total_offices: NonNegInt,
  sized_seats_named: NonNegInt,
  total_sized_seats: NonNegInt,
  sized_seat_named_fraction: z.number().min(0).max(1),
});
export type NetChangeSlice = z.infer<typeof NetChangeSliceSchema>;

export const EditionTransitionBridgeSchema = z.strictObject({
  baselineEditionId: SafeTokenSchema,
  candidateEditionId: SafeTokenSchema,
  loadedEditionId: SafeTokenSchema.nullable(),
  newly_named_existing_slots: NonNegInt,
  lost_names: NonNegInt,
  net_name_gain: z.int(),
  corrected_identities: NonNegInt,
  verified_replacements: NonNegInt,
  confirmed_vacancies: NonNegInt,
  added_elective_slots: NonNegInt,
  removed_duplicates: NonNegInt,
  unresolved_capacity: NonNegInt,
  new_candidate_stage_facts: NonNegInt,
  /** Extra source records corroborating already-counted seats (never double-counted in slot totals). */
  corroborating_source_records: NonNegInt,
  completeness_scope: z.literal('known_inventory_only'),
  byState: z.array(NetChangeSliceSchema),
  byFamily: z.array(NetChangeSliceSchema),
});
export type EditionTransitionBridge = z.infer<typeof EditionTransitionBridgeSchema>;

function roundFraction(num: number, den: number): number {
  if (den <= 0) return 0;
  return Math.round((Math.min(num, den) / den) * 10_000) / 10_000;
}

type SliceAccumulator = {
  newly_named_existing_slots: number;
  lost_names: number;
  corrected_identities: number;
  verified_replacements: number;
  confirmed_vacancies: number;
  added_elective_slots: number;
  removed_duplicates: number;
  unresolved_capacity: number;
  new_candidate_stage_facts: number;
  offices_with_names: number;
  total_offices: number;
  sized_seats_named: number;
  total_sized_seats: number;
};

function emptySlice(): SliceAccumulator {
  return {
    newly_named_existing_slots: 0,
    lost_names: 0,
    corrected_identities: 0,
    verified_replacements: 0,
    confirmed_vacancies: 0,
    added_elective_slots: 0,
    removed_duplicates: 0,
    unresolved_capacity: 0,
    new_candidate_stage_facts: 0,
    offices_with_names: 0,
    total_offices: 0,
    sized_seats_named: 0,
    total_sized_seats: 0,
  };
}

function incrementSlice(slice: SliceAccumulator, kind: SeatTransitionKind): void {
  switch (kind) {
    case 'newly_named_existing_slot':
      slice.newly_named_existing_slots += 1;
      break;
    case 'lost_name':
      slice.lost_names += 1;
      break;
    case 'corrected_identity':
      slice.corrected_identities += 1;
      break;
    case 'verified_replacement':
      slice.verified_replacements += 1;
      break;
    case 'confirmed_vacancy':
      slice.confirmed_vacancies += 1;
      break;
    case 'added_elective_slot':
      slice.added_elective_slots += 1;
      break;
    case 'removed_duplicate':
      slice.removed_duplicates += 1;
      break;
    case 'unresolved_capacity':
      slice.unresolved_capacity += 1;
      break;
    case 'new_candidate_stage_fact':
      slice.new_candidate_stage_facts += 1;
      break;
  }
}

/**
 * Computes the structured Edition Transition Bridge across editions:
 * - Separates all 9 transition & fact counts;
 * - Computes `net_name_gain = newly_named_existing_slots - lost_names` on common inventory;
 * - Deduplicates corroborating sources per `(kind, seatKey)` so 5 corroborating sources on 1 seat
 *   count ONCE while 1 person serving in 2 distinct seats counts TWICE.
 */
export function buildEditionTransitionBridge(input: {
  readonly baselineEditionId: string;
  readonly candidateEditionId: string;
  readonly loadedEditionId?: string | null;
  readonly observations: readonly SeatTransitionObservation[];
  readonly coverageInventory?: readonly CoverageInventoryEntry[];
}): EditionTransitionBridge {
  const totals = emptySlice();
  const byState = new Map<string, SliceAccumulator>();
  const byFamily = new Map<string, SliceAccumulator>();

  const getSlice = (map: Map<string, SliceAccumulator>, key: string): SliceAccumulator => {
    let acc = map.get(key);
    if (acc === undefined) {
      acc = emptySlice();
      map.set(key, acc);
    }
    return acc;
  };

  // Key strictly by (kind, seatKey) — NOT by personId — so 5 corroborating sources on 1 seat
  // count once, while 1 person serving in 2 distinct seats counts twice.
  const seenSeatTransition = new Set<string>();
  let corroboratingSourceRecords = 0;

  for (const raw of input.observations) {
    const obs = SeatTransitionObservationSchema.parse(raw);
    const dedupKey = `${obs.kind}|${obs.seatKey}`;
    if (seenSeatTransition.has(dedupKey)) {
      corroboratingSourceRecords += 1;
      continue;
    }
    seenSeatTransition.add(dedupKey);
    incrementSlice(totals, obs.kind);
    incrementSlice(getSlice(byState, obs.state), obs.kind);
    incrementSlice(getSlice(byFamily, obs.officeFamily), obs.kind);
  }

  for (const rawInv of input.coverageInventory ?? []) {
    const inv = CoverageInventoryEntrySchema.parse(rawInv);
    const st = getSlice(byState, inv.state);
    st.offices_with_names += inv.officesWithNames;
    st.total_offices += inv.totalOffices;
    st.sized_seats_named += inv.sizedSeatsNamed;
    st.total_sized_seats += inv.totalSizedSeats;

    const fam = getSlice(byFamily, inv.officeFamily);
    fam.offices_with_names += inv.officesWithNames;
    fam.total_offices += inv.totalOffices;
    fam.sized_seats_named += inv.sizedSeatsNamed;
    fam.total_sized_seats += inv.totalSizedSeats;
  }

  const finalize = (map: Map<string, SliceAccumulator>): NetChangeSlice[] =>
    [...map.entries()]
      .sort(([a], [b]) => byteOrder(a, b))
      .map(([key, acc]) =>
        NetChangeSliceSchema.parse({
          key,
          newly_named_existing_slots: acc.newly_named_existing_slots,
          lost_names: acc.lost_names,
          net_name_gain: acc.newly_named_existing_slots - acc.lost_names,
          corrected_identities: acc.corrected_identities,
          verified_replacements: acc.verified_replacements,
          confirmed_vacancies: acc.confirmed_vacancies,
          added_elective_slots: acc.added_elective_slots,
          removed_duplicates: acc.removed_duplicates,
          unresolved_capacity: acc.unresolved_capacity,
          new_candidate_stage_facts: acc.new_candidate_stage_facts,
          offices_with_names: acc.offices_with_names,
          total_offices: acc.total_offices,
          sized_seats_named: acc.sized_seats_named,
          total_sized_seats: acc.total_sized_seats,
          sized_seat_named_fraction: roundFraction(acc.sized_seats_named, acc.total_sized_seats),
        }),
      );

  return EditionTransitionBridgeSchema.parse({
    baselineEditionId: input.baselineEditionId,
    candidateEditionId: input.candidateEditionId,
    loadedEditionId: input.loadedEditionId ?? null,
    newly_named_existing_slots: totals.newly_named_existing_slots,
    lost_names: totals.lost_names,
    net_name_gain: totals.newly_named_existing_slots - totals.lost_names,
    corrected_identities: totals.corrected_identities,
    verified_replacements: totals.verified_replacements,
    confirmed_vacancies: totals.confirmed_vacancies,
    added_elective_slots: totals.added_elective_slots,
    removed_duplicates: totals.removed_duplicates,
    unresolved_capacity: totals.unresolved_capacity,
    new_candidate_stage_facts: totals.new_candidate_stage_facts,
    corroborating_source_records: corroboratingSourceRecords,
    completeness_scope: 'known_inventory_only',
    byState: finalize(byState),
    byFamily: finalize(byFamily),
  });
}

// ---------------------------------------------------------------------------------------------
// 3. One Daily Exception Report (strictly zero PII).

export const DueSourceWithoutReadSchema = z.strictObject({
  sourceId: SafeTokenSchema,
  state: z.union([StateCodeSchema, z.literal('US')]),
  expectedDay: IsoDateSchema,
  lastComparableReadOn: IsoDateSchema.nullable(),
  ageDays: NonNegInt,
  status: z.enum(['failed', 'disallowed', 'challenge', 'missing_receipt', 'overdue']),
});
export type DueSourceWithoutRead = z.infer<typeof DueSourceWithoutReadSchema>;

export const UnresolvedTimeSensitiveCheckSchema = z.strictObject({
  checkId: SafeTokenSchema,
  state: StateCodeSchema,
  officeFamily: SafeTokenSchema,
  dueDay: IsoDateSchema,
  ageDays: NonNegInt,
  reason: SafeTokenSchema,
});
export type UnresolvedTimeSensitiveCheck = z.infer<typeof UnresolvedTimeSensitiveCheckSchema>;

export const UnexpectedLossByReaderSchema = z.strictObject({
  reader: SafeTokenSchema,
  states: z.array(StateCodeSchema),
  directoriesAffected: NonNegInt,
  unexpectedLost: NonNegInt,
  maxConsecutiveNights: NonNegInt,
  causeClassification: MaterialLossCauseSchema,
  workOrderOpened: z.boolean(),
});
export type UnexpectedLossByReader = z.infer<typeof UnexpectedLossByReaderSchema>;

export const HeldDisagreementSummarySchema = z.strictObject({
  state: StateCodeSchema,
  officeFamily: SafeTokenSchema,
  reason: SafeTokenSchema,
  count: z.int().positive(),
  oldestHeldDay: IsoDateSchema,
});
export type HeldDisagreementSummary = z.infer<typeof HeldDisagreementSummarySchema>;

export const PendingAttemptSummarySchema = z.strictObject({
  attemptId: SafeTokenSchema,
  state: z.union([StateCodeSchema, z.literal('US')]),
  lane: SafeTokenSchema,
  dispatchedAt: IsoInstantSchema,
  ageHours: z.number().nonnegative(),
});
export type PendingAttemptSummary = z.infer<typeof PendingAttemptSummarySchema>;

export const OwnerDependencySchema = z.strictObject({
  dependencyId: SafeTokenSchema,
  state: z.union([StateCodeSchema, z.literal('US')]),
  category: z.enum([
    'public_records_request',
    'owner_supplied_copy',
    'manual_conflict_review',
    'repair_approval',
    'safety_stop_clearance',
  ]),
  blockingCount: NonNegInt,
  ownerAction: SafeLabelSchema,
});
export type OwnerDependency = z.infer<typeof OwnerDependencySchema>;

export const CoverageHeadlineSchema = z.strictObject({
  offices_with_names: NonNegInt,
  total_offices: NonNegInt,
  sized_seats_named: NonNegInt,
  total_sized_seats: NonNegInt,
  sized_seat_named_fraction: z.number().min(0).max(1),
  candidate_eligible_contests_with_complete_list: NonNegInt,
  candidate_explicit_empty_lists: NonNegInt,
  completeness_scope: z.literal('known_inventory_only'),
});
export type CoverageHeadline = z.infer<typeof CoverageHeadlineSchema>;

export const StaleOrWrongScopeFormSchema = z.strictObject({
  state: StateCodeSchema,
  formId: SafeTokenSchema,
  title: z.string().min(1).max(300),
  reason: z.enum(FORM_EDITION_ALARM_REASONS),
  detectedYear: z.int().min(1900).max(2100).nullable(),
  nextElectionYear: z.int().min(1900).max(2100).nullable(),
  listPageUrl: SafeUrlSchema.nullable(),
});
export type StaleOrWrongScopeForm = z.infer<typeof StaleOrWrongScopeFormSchema>;

export const DailyExceptionReportSchema = z.strictObject({
  day: IsoDateSchema,
  editions: z.strictObject({
    baselineEditionId: SafeTokenSchema,
    candidateEditionId: SafeTokenSchema,
    loadedEditionId: SafeTokenSchema.nullable(),
  }),
  dueSourcesWithoutComparableRead: z.array(DueSourceWithoutReadSchema),
  oldestUnresolvedTimeSensitiveChecks: z.array(UnresolvedTimeSensitiveCheckSchema),
  unexpectedLossesByReader: z.array(UnexpectedLossByReaderSchema),
  immediateSafetyStops: z.array(ImmediateSafetyStopSchema),
  repairWorkOrders: z.array(SharedCauseDirectoryWorkOrderSchema),
  clearedDirectories: z.array(SafeTokenSchema),
  heldDisagreements: z.array(HeldDisagreementSummarySchema),
  attemptsPendingAcknowledgment: z.array(PendingAttemptSummarySchema),
  boardPageAlarms: z.array(BoardPageAlarmSchema).default([]),
  staleOrWrongScopeForms: z.array(StaleOrWrongScopeFormSchema).default([]),
  transitionBridge: EditionTransitionBridgeSchema,
  coverageHeadline: CoverageHeadlineSchema,
  ownerDependencies: z.array(OwnerDependencySchema),
});
export type DailyExceptionReport = z.infer<typeof DailyExceptionReportSchema>;

export const DailyExceptionReportInputSchema = z.strictObject({
  day: IsoDateSchema,
  baselineEditionId: SafeTokenSchema,
  candidateEditionId: SafeTokenSchema,
  loadedEditionId: SafeTokenSchema.nullable().optional(),
  history: NightlyDirectoryHistorySchema.optional(),
  tonightStatus: z.enum(['ok', 'partial', 'failed']).optional(),
  tonightObservations: z.array(NightlyDirectoryObservationSchema).default([]),
  safetySignals: z.array(ProvenWrongAssignmentSignalSchema).default([]),
  replayComparisons: z.array(ReplayComparisonInputSchema).default([]),
  dueSourcesWithoutComparableRead: z.array(DueSourceWithoutReadSchema).default([]),
  unresolvedTimeSensitiveChecks: z.array(UnresolvedTimeSensitiveCheckSchema).default([]),
  heldDisagreements: z.array(HeldDisagreementSummarySchema).default([]),
  attemptsPendingAcknowledgment: z.array(PendingAttemptSummarySchema).default([]),
  boardPageAlarms: z.array(BoardPageAlarmSchema).default([]),
  staleOrWrongScopeForms: z.array(StaleOrWrongScopeFormSchema).default([]),
  transitionObservations: z.array(SeatTransitionObservationSchema).default([]),
  coverageInventory: z.array(CoverageInventoryEntrySchema).default([]),
  candidateEligibleContestsWithCompleteList: NonNegInt.default(0),
  candidateExplicitEmptyLists: NonNegInt.default(0),
  ownerDependencies: z.array(OwnerDependencySchema).default([]),
});
export type DailyExceptionReportInput = z.infer<typeof DailyExceptionReportInputSchema>;

/** Parses and validates a local JSON input payload for `daily-exception-report`. */
export function parseDailyExceptionReportInput(raw: unknown): DailyExceptionReportInput {
  return DailyExceptionReportInputSchema.parse(raw);
}

/**
 * Produces the single Daily Exception Report and updated nightly directory history from edition
 * bridge inputs, due-source receipts, held disagreements, pending attempts, owner dependencies,
 * 2-night shared-cause work orders, and 0-night immediate safety stops.
 */
export function buildDailyExceptionReport(input: z.input<typeof DailyExceptionReportInputSchema>): {
  readonly report: DailyExceptionReport;
  readonly evaluation: NightlyDirectoryWorkOrderEvaluation;
} {
  const parsed = DailyExceptionReportInputSchema.parse(input);
  const evaluation = evaluateNightlyDirectoryWorkOrders({
    history: parsed.history ?? { nights: [] },
    tonight: {
      day: parsed.day,
      editionId: parsed.candidateEditionId,
      ...(parsed.tonightStatus !== undefined ? { status: parsed.tonightStatus } : {}),
      observations: parsed.tonightObservations,
    },
    safetySignals: parsed.safetySignals,
    replayComparisons: parsed.replayComparisons,
  });

  const transitionBridge = buildEditionTransitionBridge({
    baselineEditionId: parsed.baselineEditionId,
    candidateEditionId: parsed.candidateEditionId,
    loadedEditionId: parsed.loadedEditionId ?? null,
    observations: parsed.transitionObservations,
    coverageInventory: parsed.coverageInventory,
  });

  const workOrderReaders = new Set(evaluation.workOrders.map((wo) => wo.reader));
  const workOrderCauseByReader = new Map<string, MaterialLossCause>();
  for (const wo of evaluation.workOrders) {
    workOrderCauseByReader.set(wo.reader, wo.causeClassification);
  }
  const replayByDir = new Map<string, MaterialLossCause>();
  for (const replay of parsed.replayComparisons) {
    replayByDir.set(replay.directory, classifyMaterialLossCause(replay));
  }

  const byReader = new Map<
    string,
    {
      states: Set<string>;
      directories: Set<string>;
      unexpectedLost: number;
      maxConsecutiveNights: number;
      cause: MaterialLossCause;
    }
  >();

  for (const obs of parsed.tonightObservations) {
    if (obs.unexpectedLost <= 0) continue;
    const entry = byReader.get(obs.reader) ?? {
      states: new Set<string>(),
      directories: new Set<string>(),
      unexpectedLost: 0,
      maxConsecutiveNights: 0,
      cause:
        workOrderCauseByReader.get(obs.reader) ?? replayByDir.get(obs.directory) ?? 'unclassified',
    };
    entry.states.add(obs.state);
    entry.directories.add(obs.directory);
    entry.unexpectedLost += obs.unexpectedLost;
    const streak = evaluation.activeStreaks[obs.directory] ?? 0;
    if (streak > entry.maxConsecutiveNights) entry.maxConsecutiveNights = streak;
    if (entry.cause === 'unclassified') {
      entry.cause = replayByDir.get(obs.directory) ?? 'unclassified';
    }
    byReader.set(obs.reader, entry);
  }

  const unexpectedLossesByReader: UnexpectedLossByReader[] = [...byReader.entries()]
    .map(([reader, data]) => ({
      reader,
      states: [...data.states].sort(byteOrder),
      directoriesAffected: data.directories.size,
      unexpectedLost: data.unexpectedLost,
      maxConsecutiveNights: data.maxConsecutiveNights,
      causeClassification: data.cause,
      workOrderOpened: workOrderReaders.has(reader),
    }))
    .sort((a, b) => b.unexpectedLost - a.unexpectedLost || byteOrder(a.reader, b.reader));

  const dueSourcesWithoutComparableRead = [...parsed.dueSourcesWithoutComparableRead].sort(
    (a, b) =>
      b.ageDays - a.ageDays || byteOrder(a.state, b.state) || byteOrder(a.sourceId, b.sourceId),
  );

  const oldestUnresolvedTimeSensitiveChecks = [...parsed.unresolvedTimeSensitiveChecks].sort(
    (a, b) =>
      byteOrder(a.dueDay, b.dueDay) || b.ageDays - a.ageDays || byteOrder(a.checkId, b.checkId),
  );

  const heldDisagreements = [...parsed.heldDisagreements].sort(
    (a, b) =>
      b.count - a.count ||
      byteOrder(a.oldestHeldDay, b.oldestHeldDay) ||
      byteOrder(a.state, b.state),
  );

  const attemptsPendingAcknowledgment = [...parsed.attemptsPendingAcknowledgment].sort(
    (a, b) => b.ageHours - a.ageHours || byteOrder(a.attemptId, b.attemptId),
  );

  const ownerDependencies = [...parsed.ownerDependencies].sort(
    (a, b) =>
      b.blockingCount - a.blockingCount ||
      byteOrder(a.state, b.state) ||
      byteOrder(a.dependencyId, b.dependencyId),
  );

  const boardPageAlarms = [...parsed.boardPageAlarms].sort(
    (a, b) =>
      byteOrder(a.state, b.state) ||
      byteOrder(a.kind, b.kind) ||
      byteOrder(a.unitKey, b.unitKey) ||
      byteOrder(a.alarmId, b.alarmId),
  );

  const staleOrWrongScopeForms = [...parsed.staleOrWrongScopeForms].sort(
    (a, b) =>
      byteOrder(a.state, b.state) || byteOrder(a.reason, b.reason) || byteOrder(a.formId, b.formId),
  );

  for (const formAlarm of staleOrWrongScopeForms) {
    if (containsContactPii(formAlarm.title)) {
      throw new Error(`Form alarm ${formAlarm.formId} contains prohibited contact data`);
    }
  }

  let officesWithNames = 0;
  let totalOffices = 0;
  let sizedSeatsNamed = 0;
  let totalSizedSeats = 0;
  for (const inv of parsed.coverageInventory) {
    officesWithNames += inv.officesWithNames;
    totalOffices += inv.totalOffices;
    sizedSeatsNamed += inv.sizedSeatsNamed;
    totalSizedSeats += inv.totalSizedSeats;
  }

  const coverageHeadline: CoverageHeadline = {
    offices_with_names: officesWithNames,
    total_offices: totalOffices,
    sized_seats_named: sizedSeatsNamed,
    total_sized_seats: totalSizedSeats,
    sized_seat_named_fraction: roundFraction(sizedSeatsNamed, totalSizedSeats),
    candidate_eligible_contests_with_complete_list:
      parsed.candidateEligibleContestsWithCompleteList,
    candidate_explicit_empty_lists: parsed.candidateExplicitEmptyLists,
    completeness_scope: 'known_inventory_only',
  };

  // Validate owner dependency descriptions contain no contact PII.
  for (const dep of ownerDependencies) {
    if (containsContactPii(dep.ownerAction)) {
      throw new Error(`Owner dependency ${dep.dependencyId} contains prohibited contact data`);
    }
  }

  const report = DailyExceptionReportSchema.parse({
    day: parsed.day,
    editions: {
      baselineEditionId: parsed.baselineEditionId,
      candidateEditionId: parsed.candidateEditionId,
      loadedEditionId: parsed.loadedEditionId ?? null,
    },
    dueSourcesWithoutComparableRead,
    oldestUnresolvedTimeSensitiveChecks,
    unexpectedLossesByReader,
    immediateSafetyStops: [...evaluation.immediateSafetyStops],
    repairWorkOrders: [...evaluation.workOrders],
    clearedDirectories: [...evaluation.clearedDirectories],
    heldDisagreements,
    attemptsPendingAcknowledgment,
    boardPageAlarms,
    staleOrWrongScopeForms,
    transitionBridge,
    coverageHeadline,
    ownerDependencies,
  });

  return { report, evaluation };
}

/** Renders the Daily Exception Report as concise, strictly zero-PII Markdown lines. */
export function renderDailyExceptionReportMarkdown(report: DailyExceptionReport): string[] {
  const lines: string[] = [
    `### Daily exception report (${report.day})`,
    '',
    `- Editions: baseline=\`${report.editions.baselineEditionId}\`, candidate=\`${report.editions.candidateEditionId}\`, loaded=\`${report.editions.loadedEditionId ?? 'pending'}\``,
    `- Known inventory coverage (does not imply national completeness): ${String(report.coverageHeadline.offices_with_names)}/${String(report.coverageHeadline.total_offices)} offices with names; ${String(report.coverageHeadline.sized_seats_named)}/${String(report.coverageHeadline.total_sized_seats)} sized seats named (${(report.coverageHeadline.sized_seat_named_fraction * 100).toFixed(1)}%)`,
    `- Candidate lists: ${String(report.coverageHeadline.candidate_eligible_contests_with_complete_list)} eligible contests with complete dated list (${String(report.coverageHeadline.candidate_explicit_empty_lists)} explicit empty lists)`,
    `- Edition transition bridge: net_name_gain=${String(report.transitionBridge.net_name_gain)} (newly_named_existing_slots=${String(report.transitionBridge.newly_named_existing_slots)}, lost_names=${String(report.transitionBridge.lost_names)}), corrected_identities=${String(report.transitionBridge.corrected_identities)}, verified_replacements=${String(report.transitionBridge.verified_replacements)}, confirmed_vacancies=${String(report.transitionBridge.confirmed_vacancies)}, added_elective_slots=${String(report.transitionBridge.added_elective_slots)}, removed_duplicates=${String(report.transitionBridge.removed_duplicates)}, unresolved_capacity=${String(report.transitionBridge.unresolved_capacity)}, new_candidate_stage_facts=${String(report.transitionBridge.new_candidate_stage_facts)}`,
  ];

  if (report.immediateSafetyStops.length > 0) {
    lines.push(
      '',
      '#### Immediate safety stops (0-night wait)',
      '',
      '| State | Reader | Directory | Reason | Affected seats | Action |',
      '|---|---|---|---|---:|---|',
      ...report.immediateSafetyStops.map(
        (stop) =>
          `| ${stop.state} | ${stop.reader} | ${stop.directory} | ${stop.reason} | ${String(stop.affectedSeats)} | ${stop.action} |`,
      ),
    );
  }

  if (report.repairWorkOrders.length > 0) {
    lines.push(
      '',
      '#### Two-night shared-cause directory work orders',
      '',
      '| Shared cause | Reader | States | Directories | Nights | Unexpected lost | Classification |',
      '|---|---|---|---:|---:|---:|---|',
      ...report.repairWorkOrders.map(
        (wo) =>
          `| ${wo.sharedCauseKey} | ${wo.reader} | ${wo.states.join(', ')} | ${String(wo.directories.length)} | ${String(wo.consecutiveNights)} | ${String(wo.totalUnexpectedLost)} | ${wo.causeClassification} |`,
      ),
    );
  }

  if (report.dueSourcesWithoutComparableRead.length > 0) {
    lines.push(
      '',
      '#### Due sources without comparable read',
      '',
      '| State | Source | Expected day | Last comparable read | Age (days) | Status |',
      '|---|---|---|---|---:|---|',
      ...report.dueSourcesWithoutComparableRead.map(
        (src) =>
          `| ${src.state} | ${src.sourceId} | ${src.expectedDay} | ${src.lastComparableReadOn ?? 'none'} | ${String(src.ageDays)} | ${src.status} |`,
      ),
    );
  }

  if (report.oldestUnresolvedTimeSensitiveChecks.length > 0) {
    lines.push(
      '',
      '#### Oldest unresolved time-sensitive checks',
      '',
      '| Check | State | Family | Due day | Age (days) | Reason |',
      '|---|---|---|---|---:|---|',
      ...report.oldestUnresolvedTimeSensitiveChecks.map(
        (chk) =>
          `| ${chk.checkId} | ${chk.state} | ${chk.officeFamily} | ${chk.dueDay} | ${String(chk.ageDays)} | ${chk.reason} |`,
      ),
    );
  }

  if (report.unexpectedLossesByReader.length > 0) {
    lines.push(
      '',
      '#### Unexpected losses by reader',
      '',
      '| Reader | States | Directories | Unexpected lost | Streak | Classification | Work order |',
      '|---|---|---:|---:|---:|---|---|',
      ...report.unexpectedLossesByReader.map(
        (row) =>
          `| ${row.reader} | ${row.states.join(', ')} | ${String(row.directoriesAffected)} | ${String(row.unexpectedLost)} | ${String(row.maxConsecutiveNights)} | ${row.causeClassification} | ${row.workOrderOpened ? 'opened' : 'watching'} |`,
      ),
    );
  }

  if (report.heldDisagreements.length > 0) {
    lines.push(
      '',
      '#### Held disagreements',
      '',
      '| State | Family | Reason | Count | Oldest held |',
      '|---|---|---|---:|---|',
      ...report.heldDisagreements.map(
        (item) =>
          `| ${item.state} | ${item.officeFamily} | ${item.reason} | ${String(item.count)} | ${item.oldestHeldDay} |`,
      ),
    );
  }

  if (report.attemptsPendingAcknowledgment.length > 0) {
    lines.push(
      '',
      '#### Attempts pending acknowledgment',
      '',
      '| Attempt | State | Lane | Dispatched at | Age (hours) |',
      '|---|---|---|---|---:|',
      ...report.attemptsPendingAcknowledgment.map(
        (att) =>
          `| ${att.attemptId} | ${att.state} | ${att.lane} | ${att.dispatchedAt} | ${att.ageHours.toFixed(1)} |`,
      ),
    );
  }

  if (report.transitionBridge.byState.length > 0) {
    lines.push(
      '',
      '#### Net changes by state',
      '',
      '| State | Newly named | Lost | Net gain | Replacements | Vacancies | Offices named | Sized seats named % |',
      '|---|---:|---:|---:|---:|---:|---:|---:|',
      ...report.transitionBridge.byState.map(
        (st) =>
          `| ${st.key} | ${String(st.newly_named_existing_slots)} | ${String(st.lost_names)} | ${String(st.net_name_gain)} | ${String(st.verified_replacements)} | ${String(st.confirmed_vacancies)} | ${String(st.offices_with_names)}/${String(st.total_offices)} | ${(st.sized_seat_named_fraction * 100).toFixed(1)}% |`,
      ),
    );
  }

  if (report.transitionBridge.byFamily.length > 0) {
    lines.push(
      '',
      '#### Net changes by office family',
      '',
      '| Family | Newly named | Lost | Net gain | Replacements | Vacancies | Offices named | Sized seats named % |',
      '|---|---:|---:|---:|---:|---:|---:|---:|',
      ...report.transitionBridge.byFamily.map(
        (fam) =>
          `| ${fam.key} | ${String(fam.newly_named_existing_slots)} | ${String(fam.lost_names)} | ${String(fam.net_name_gain)} | ${String(fam.verified_replacements)} | ${String(fam.confirmed_vacancies)} | ${String(fam.offices_with_names)}/${String(fam.total_offices)} | ${(fam.sized_seat_named_fraction * 100).toFixed(1)}% |`,
      ),
    );
  }

  if (report.boardPageAlarms.length > 0) {
    lines.push(
      '',
      '#### Board-page alarms',
      '',
      '| State | Unit | Office type | Alarm | Detected on | Detail |',
      '|---|---|---|---|---|---|',
      ...report.boardPageAlarms.map((alarm) => {
        const detail =
          alarm.kind === 'stale_after_45_days'
            ? `seat_change=${alarm.seatChangeDay ?? 'unknown'}`
            : alarm.kind === 'half_names_gone'
              ? `old=${String(alarm.oldNameCount ?? 0)}, new=${String(alarm.newNameCount ?? 0)}, removed=${String(alarm.removedNameCount ?? 0)}`
              : `refusal=${alarm.refusalReason ?? 'unknown'}`;
        return `| ${alarm.state} | ${alarm.unitKey} | ${alarm.officeTypeId} | ${alarm.kind} | ${alarm.detectedOn} | ${detail} |`;
      }),
    );
  }

  if (report.staleOrWrongScopeForms.length > 0) {
    lines.push(
      '',
      '#### Stale or wrong-scope filing forms',
      '',
      '| State | Form | Title | Reason | Detected year | Next election year | List page |',
      '|---|---|---|---|---:|---:|---|',
      ...report.staleOrWrongScopeForms.map(
        (item) =>
          `| ${item.state} | ${item.formId} | ${item.title} | ${item.reason} | ${item.detectedYear === null ? 'none' : String(item.detectedYear)} | ${item.nextElectionYear === null ? 'none' : String(item.nextElectionYear)} | ${item.listPageUrl ?? 'none'} |`,
      ),
    );
  }

  if (report.ownerDependencies.length > 0) {
    lines.push(
      '',
      '#### Owner dependencies',
      '',
      '| Dependency | State | Category | Blocking | Owner action |',
      '|---|---|---|---:|---|',
      ...report.ownerDependencies.map(
        (dep) =>
          `| ${dep.dependencyId} | ${dep.state} | ${dep.category} | ${String(dep.blockingCount)} | ${dep.ownerAction} |`,
      ),
    );
  }

  return lines;
}
