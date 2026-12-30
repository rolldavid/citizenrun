// Daily scheduled runner for pending special-election order watches (`data/filings/special-watch-list.yaml`).
//
// Evaluates every pending watch entry on a daily per-order schedule in the state's civil time zone,
// tracking the permitted publisher, last comparable check, and signed-order status. Overdue watches
// whose `watch_to` date passes without a verified signed order are carried into explicit review
// rather than dropped silently. Blocked publishers (such as hosts refusing automated clients) are
// routed to manual review and receive zero automated HTTP requests.
//
// Strict invariants:
// - Watching an entry NEVER creates a vacancy, election, or officeholder mutation by itself.
// - A contingent seat stays occupied until separate verified vacancy evidence confirms the
//   incumbent actually vacated the seat.
// - Only a verified signed order converts into a versioned special-election entry plus filing
//   track, results, and transition obligations.
import {
  IsoDateSchema,
  IsoInstantSchema,
  SafeUrlSchema,
  StateCodeSchema,
  TrackSchema,
  localDateTimeIn,
} from '@citizenrun/shared';
import type { TrackKind } from '@citizenrun/shared';
import { z } from 'zod';
import type { DataBucket } from '../lib/bucket.ts';
import { SpecialElectionEntrySchema, loadSpecialWatchList } from '../lib/data-files.ts';
import type { SpecialElectionEntry, SpecialWatchEntry } from '../lib/data-files.ts';
import type { RunContext } from '../lib/runner.ts';
import { loadTimezoneRegister, zoneForState } from '../lib/timezones.ts';
import { UNKNOWN_OPEN_LOOKBACK_DAYS, localDate } from './windows.ts';
import type { FilingWindow, ZoneResolver } from './windows.ts';
import { addDays } from '@citizenrun/rules';

const SPECIAL_WATCH_STATE_KEY = 'pipeline-state/filings/special-watch/state.json';

export const SpecialWatchStatusSchema = z.enum([
  'awaiting_order',
  'signed_order_verified',
  'expired_in_review',
  'called',
]);
export type SpecialWatchStatus = z.infer<typeof SpecialWatchStatusSchema>;

export const SpecialWatchActionSchema = z.enum([
  'before_watch_window',
  'check_permitted_publisher',
  'manual_review_required',
  'already_checked_today',
  'carry_overdue_to_review',
  'converted_to_election',
]);
export type SpecialWatchAction = z.infer<typeof SpecialWatchActionSchema>;

export const SpecialWatchRecordSchema = z.strictObject({
  id: z.string().min(1).max(120),
  state: StateCodeSchema,
  seat: z.string().min(1).max(120),
  office_type_id: z.string().min(1).max(120),
  district_key: z.string().min(1).max(120).nullable(),
  seat_label: z.string().min(1).max(120).nullable(),
  contingent: z.boolean(),
  contingent_on: z.string().min(1).max(200).nullable(),
  permitted_publisher: z.string().min(1).max(253),
  order_source_url: SafeUrlSchema,
  order_source_access: z.enum(['reachable', 'blocked']),
  watch_from: IsoDateSchema,
  watch_to: IsoDateSchema,
  last_comparable_check_at: IsoInstantSchema.nullable(),
  signed_order_status: SpecialWatchStatusSchema,
  seat_occupied: z.boolean(),
  review_required: z.boolean(),
  review_reason: z.string().min(1).max(300).nullable(),
});
export type SpecialWatchRecord = z.infer<typeof SpecialWatchRecordSchema>;

export const SpecialWatchStateFileSchema = z.strictObject({
  version: z.literal(1),
  updated_at: IsoInstantSchema,
  records: z.array(SpecialWatchRecordSchema),
});
export type SpecialWatchStateFile = z.infer<typeof SpecialWatchStateFileSchema>;

export type SpecialWatchCheckPlanItem = {
  readonly entry: SpecialWatchEntry;
  readonly localDay: string;
  readonly timezone: string;
  readonly permittedPublisher: string;
  readonly action: SpecialWatchAction;
  readonly dueNow: boolean;
  readonly automatedFetchPermitted: boolean;
  readonly overduePastExpiry: boolean;
  readonly lastComparableCheckAt: string | null;
  readonly signedOrderStatus: SpecialWatchStatus;
  /** Watches NEVER create vacancies or elections by themselves. */
  readonly createsVacancy: false;
  readonly createsElection: false;
  readonly seatRemainsOccupied: boolean;
};

export type SpecialWatchCheckOutcome = {
  readonly id: string;
  readonly comparableCheckAt: string | null;
  readonly signedOrder: VerifiedSignedOrder | null;
  readonly checkedVia: 'automated_publisher' | 'manual_review' | 'skipped';
  readonly error?: string | null;
};

/** Separate evidence proving an incumbent actually vacated a contingent seat. */
export const SeparateVacancyEvidenceSchema = z.strictObject({
  verified: z.boolean(),
  vacatedOn: IsoDateSchema,
  sourceUrl: SafeUrlSchema,
  authority: z.string().min(1).max(160),
  quote: z.string().min(1).max(500),
});
export type SeparateVacancyEvidence = z.infer<typeof SeparateVacancyEvidenceSchema>;

/** Verified signed writ, proclamation, or election order published by an official authority. */
export const VerifiedSignedOrderSchema = z.strictObject({
  orderId: z.string().min(1).max(120),
  orderUrl: SafeUrlSchema,
  authority: z.string().min(1).max(160),
  signedOn: IsoDateSchema,
  electionDate: IsoDateSchema,
  primaryDate: IsoDateSchema.nullable().default(null),
  termEnd: IsoDateSchema.nullable().default(null),
  filingOpensOn: IsoDateSchema.nullable().default(null),
  filingClosesOn: IsoDateSchema,
  filingTrack: TrackSchema.default('nonpartisan'),
  quote: z.string().min(1).max(2000),
  ruleCitation: z.string().min(1).max(300).nullable().default(null),
  templateKey: z
    .string()
    .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/)
    .optional(),
  separateVacancyEvidence: SeparateVacancyEvidenceSchema.nullable().default(null),
});
export type VerifiedSignedOrder = z.infer<typeof VerifiedSignedOrderSchema>;

export type SpecialOrderObligations = {
  readonly filingTrackObligation: {
    readonly kind: 'filing_track';
    readonly watchId: string;
    readonly state: string;
    readonly authority: string;
    readonly electionDate: string;
    readonly track: TrackKind;
    readonly opensOn: string;
    readonly closesOn: string;
  };
  readonly resultsObligation: {
    readonly kind: 'results';
    readonly watchId: string;
    readonly state: string;
    readonly authority: string;
    readonly electionDate: string;
    readonly primaryDate: string | null;
  };
  readonly transitionObligation: {
    readonly kind: 'transition';
    readonly watchId: string;
    readonly state: string;
    readonly authority: string;
    readonly officeTypeId: string;
    readonly districtKey: string | null;
    readonly electionDate: string;
    readonly termEnd: string | null;
    readonly requiresSeparateServiceProof: true;
  };
};

export type SignedOrderConversionResult =
  | {
      readonly status: 'converted';
      readonly watchId: string;
      readonly specialElectionEntry: SpecialElectionEntry;
      readonly filingWatch: FilingWindow;
      readonly obligations: SpecialOrderObligations;
      readonly seatVacated: boolean;
      readonly incumbentRemainsOnScreen: boolean;
    }
  | {
      readonly status: 'held_contingent_seat_occupied' | 'rejected_invalid_order';
      readonly watchId: string;
      readonly reason: string;
      readonly seatVacated: false;
      readonly incumbentRemainsOnScreen: true;
    };

export type RunSpecialWatchResult = {
  readonly generatedAt: string;
  readonly totalWatches: number;
  readonly plan: readonly SpecialWatchCheckPlanItem[];
  readonly checkedCount: number;
  readonly manualReviewCount: number;
  readonly expiredInReviewCount: number;
  readonly conversions: readonly SignedOrderConversionResult[];
  readonly createdVacancies: readonly never[];
  readonly createdElectionsByWatchAlone: readonly never[];
  readonly state: SpecialWatchStateFile;
};

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

function hostOf(url: string): string {
  return new URL(url).hostname.toLowerCase();
}

/** `pipeline-state/filings/special-watch/state.json`. */
export function specialWatchStateKey(): string {
  return SPECIAL_WATCH_STATE_KEY;
}

/**
 * Pure: computes today's per-order daily check plan for every entry in `special-watch-list.yaml`.
 *
 * - Evaluates each order in its state's civil time zone.
 * - Routes blocked publishers to `manual_review_required` (`automatedFetchPermitted: false`).
 * - Carries expired awaiting orders past `watch_to` into `carry_overdue_to_review`.
 * - Guarantees watching never creates a vacancy or election by itself.
 */
export function planSpecialWatchChecks(input: {
  readonly entries: readonly SpecialWatchEntry[];
  readonly previousState: SpecialWatchStateFile | null;
  readonly now: Date;
  readonly zoneOf: ZoneResolver;
  readonly states?: readonly string[] | null;
}): SpecialWatchCheckPlanItem[] {
  const prevById = new Map<string, SpecialWatchRecord>(
    (input.previousState?.records ?? []).map((record) => [record.id, record]),
  );
  const inScope = (state: string): boolean =>
    input.states === undefined || input.states === null || input.states.includes(state);

  const items: SpecialWatchCheckPlanItem[] = [];
  for (const entry of input.entries) {
    if (!inScope(entry.state)) {
      continue;
    }
    const timezone = input.zoneOf(entry.state, entry.district_key) ?? 'America/New_York';
    const localDay = localDate(input.now, timezone);
    const prev = prevById.get(entry.id);
    const lastCheck = prev?.last_comparable_check_at ?? null;
    const lastCheckLocalDay =
      lastCheck === null ? null : localDateTimeIn(timezone, new Date(lastCheck)).date;
    const permittedPublisher = hostOf(entry.order_source_url);

    const effectiveStatus: SpecialWatchStatus =
      entry.status === 'called'
        ? 'called'
        : prev?.signed_order_status === 'signed_order_verified'
          ? 'signed_order_verified'
          : localDay > entry.watch_to
            ? 'expired_in_review'
            : 'awaiting_order';

    const overduePastExpiry = effectiveStatus === 'expired_in_review';
    const checkedToday = lastCheckLocalDay !== null && lastCheckLocalDay >= localDay;

    let action: SpecialWatchAction;
    let dueNow = false;
    let automatedFetchPermitted = false;

    if (effectiveStatus === 'called' || effectiveStatus === 'signed_order_verified') {
      action = 'converted_to_election';
    } else if (overduePastExpiry) {
      action = 'carry_overdue_to_review';
      dueNow = true;
      automatedFetchPermitted = false;
    } else if (localDay < entry.watch_from) {
      action = 'before_watch_window';
    } else if (entry.order_source_access === 'blocked') {
      action = 'manual_review_required';
      dueNow = !checkedToday;
      automatedFetchPermitted = false;
    } else if (checkedToday) {
      action = 'already_checked_today';
    } else {
      action = 'check_permitted_publisher';
      dueNow = true;
      automatedFetchPermitted = true;
    }

    items.push({
      entry,
      localDay,
      timezone,
      permittedPublisher,
      action,
      dueNow,
      automatedFetchPermitted,
      overduePastExpiry,
      lastComparableCheckAt: lastCheck,
      signedOrderStatus: effectiveStatus,
      createsVacancy: false,
      createsElection: false,
      seatRemainsOccupied: entry.contingent
        ? (prev?.seat_occupied ?? true)
        : (prev?.seat_occupied ?? true),
    });
  }

  return items.sort(
    (a, b) => byteOrder(a.entry.state, b.entry.state) || byteOrder(a.entry.id, b.entry.id),
  );
}

/**
 * Pure: converts a verified signed order into a schema-valid `SpecialElectionEntry`, a filing
 * window watch, and explicit filing-track, results, and transition obligations.
 *
 * Strict guards:
 * - Refuses future signed-on timestamps or untrusted publisher hosts (unless explicitly approved).
 * - For contingent seats (`contingent: true`), refuses to vacate the seat or emit an active
 *   special election until separate verified vacancy evidence confirms the seat was vacated.
 */
export function convertSignedOrderToRaceWatch(input: {
  readonly watch: SpecialWatchEntry;
  readonly signedOrder: VerifiedSignedOrder;
  readonly now: Date;
  readonly additionalPermittedHosts?: ReadonlySet<string>;
}): SignedOrderConversionResult {
  const order = VerifiedSignedOrderSchema.parse(input.signedOrder);
  const nowDay = input.now.toISOString().slice(0, 10);

  if (order.signedOn > nowDay) {
    return {
      status: 'rejected_invalid_order',
      watchId: input.watch.id,
      reason: 'signed_on date cannot be in the future',
      seatVacated: false,
      incumbentRemainsOnScreen: true,
    };
  }

  const expectedHost = hostOf(input.watch.order_source_url);
  const orderHost = hostOf(order.orderUrl);
  const permitted =
    orderHost === expectedHost || (input.additionalPermittedHosts?.has(orderHost) ?? false);
  if (!permitted) {
    return {
      status: 'rejected_invalid_order',
      watchId: input.watch.id,
      reason: `order publisher host ${orderHost} does not match permitted publisher ${expectedHost}`,
      seatVacated: false,
      incumbentRemainsOnScreen: true,
    };
  }

  if (input.watch.contingent) {
    const separate = order.separateVacancyEvidence;
    if (separate === null || !separate.verified || separate.vacatedOn > nowDay) {
      return {
        status: 'held_contingent_seat_occupied',
        watchId: input.watch.id,
        reason:
          'contingent seat stays occupied until separate verified vacancy evidence confirms the seat is vacated',
        seatVacated: false,
        incumbentRemainsOnScreen: true,
      };
    }
  }

  const target =
    input.watch.district_key !== null
      ? {
          office_type_id: input.watch.office_type_id,
          district_key: input.watch.district_key,
          ...(input.watch.seat_label !== null ? { seat_label: input.watch.seat_label } : {}),
        }
      : {
          office_type_id: input.watch.office_type_id,
          jurisdiction_kind: 'state' as const,
          template_key: order.templateKey ?? input.watch.office_type_id,
          ...(input.watch.seat_label !== null ? { seat_label: input.watch.seat_label } : {}),
        };

  const opensOn = order.filingOpensOn ?? addDays(order.filingClosesOn, -UNKNOWN_OPEN_LOOKBACK_DAYS);

  const specialElectionEntry = SpecialElectionEntrySchema.parse({
    id: `${input.watch.id}-${order.electionDate}`,
    state: input.watch.state,
    kind: 'special',
    election_date: order.electionDate,
    primary_date: order.primaryDate,
    party: null,
    elects_outright: true,
    term_end: order.termEnd,
    seats: 1,
    target,
    filing: [
      {
        track: order.filingTrack,
        opens_on: order.filingOpensOn,
        closes_on: order.filingClosesOn,
        basis: 'scraped',
        rule_citation: order.ruleCitation,
      },
    ],
    source_url: order.orderUrl,
    quote: order.quote,
    rule_citation: order.ruleCitation,
    verified_on: order.signedOn,
    notes: `Converted from special watch ${input.watch.id} via signed order ${order.orderId}.`,
  });

  const filingWatch: FilingWindow = {
    state: input.watch.state,
    jurisdictionKey: null,
    opensOn,
    closesOn: order.filingClosesOn,
    electionDate: order.electionDate,
  };

  const obligations: SpecialOrderObligations = {
    filingTrackObligation: {
      kind: 'filing_track',
      watchId: input.watch.id,
      state: input.watch.state,
      authority: order.authority,
      electionDate: order.electionDate,
      track: order.filingTrack,
      opensOn,
      closesOn: order.filingClosesOn,
    },
    resultsObligation: {
      kind: 'results',
      watchId: input.watch.id,
      state: input.watch.state,
      authority: order.authority,
      electionDate: order.electionDate,
      primaryDate: order.primaryDate,
    },
    transitionObligation: {
      kind: 'transition',
      watchId: input.watch.id,
      state: input.watch.state,
      authority: order.authority,
      officeTypeId: input.watch.office_type_id,
      districtKey: input.watch.district_key,
      electionDate: order.electionDate,
      termEnd: order.termEnd,
      requiresSeparateServiceProof: true,
    },
  };

  const seatVacated = input.watch.contingent && order.separateVacancyEvidence?.verified === true;

  return {
    status: 'converted',
    watchId: input.watch.id,
    specialElectionEntry,
    filingWatch,
    obligations,
    seatVacated,
    incumbentRemainsOnScreen: !seatVacated,
  };
}

/** Reads persisted special-watch tracking state from the bucket, or null when absent. */
export async function readSpecialWatchState(
  bucket: DataBucket,
): Promise<SpecialWatchStateFile | null> {
  return bucket.readIndexFile(specialWatchStateKey(), SpecialWatchStateFileSchema);
}

/** Writes persisted special-watch tracking state to the bucket. */
export async function writeSpecialWatchState(
  bucket: DataBucket,
  state: SpecialWatchStateFile,
): Promise<void> {
  await bucket.putJson(
    specialWatchStateKey(),
    SpecialWatchStateFileSchema.parse(state),
    SpecialWatchStateFileSchema,
  );
}

export type RunSpecialWatchChecksDeps = {
  readonly entries?: readonly SpecialWatchEntry[];
  readonly zoneOf?: ZoneResolver;
  readonly states?: readonly string[] | null;
  readonly checkOrder?: (item: SpecialWatchCheckPlanItem) => Promise<SpecialWatchCheckOutcome>;
  readonly additionalPermittedHosts?: ReadonlySet<string>;
};

/**
 * Scheduled daily caller for all pending special-order watches in `data/filings/special-watch-list.yaml`.
 * Never automatically fetches blocked publishers, carries overdue expired items into review,
 * converts verified signed orders while keeping contingent seats occupied without separate vacancy
 * evidence, and persists durable per-order state unless `ctx.bucket.dryRun` is true.
 */
export async function runSpecialWatchChecks(
  ctx: RunContext,
  deps: RunSpecialWatchChecksDeps = {},
): Promise<RunSpecialWatchResult> {
  const entries = deps.entries ?? (await loadSpecialWatchList());
  let zoneOf = deps.zoneOf;
  if (zoneOf === undefined) {
    const register = await loadTimezoneRegister();
    zoneOf = (state) => zoneForState(register, state);
  }

  const previousState = await readSpecialWatchState(ctx.bucket);
  const plan = planSpecialWatchChecks({
    entries,
    previousState,
    now: ctx.now,
    zoneOf,
    ...(deps.states !== undefined ? { states: deps.states } : {}),
  });

  const conversions: SignedOrderConversionResult[] = [];
  const nextRecords: SpecialWatchRecord[] = [];
  let checkedCount = 0;
  let manualReviewCount = 0;
  let expiredInReviewCount = 0;

  for (const item of plan) {
    let lastCheck = item.lastComparableCheckAt;
    let status: SpecialWatchStatus = item.signedOrderStatus;
    let seatOccupied = item.seatRemainsOccupied;
    let reviewRequired = false;
    let reviewReason: string | null = null;

    if (item.action === 'carry_overdue_to_review') {
      expiredInReviewCount += 1;
      reviewRequired = true;
      reviewReason = `watch expired on ${item.entry.watch_to} without a verified signed order`;
    } else if (item.action === 'manual_review_required') {
      manualReviewCount += 1;
      reviewRequired = true;
      reviewReason = `publisher ${item.permittedPublisher} is blocked for automated fetches; manual review required`;
    } else if (item.action === 'check_permitted_publisher') {
      if (deps.checkOrder !== undefined) {
        const outcome = await deps.checkOrder(item);
        if (outcome.comparableCheckAt !== null) {
          lastCheck = outcome.comparableCheckAt;
          checkedCount += 1;
        }
        if (outcome.signedOrder !== null) {
          const conversion = convertSignedOrderToRaceWatch({
            watch: item.entry,
            signedOrder: outcome.signedOrder,
            now: ctx.now,
            ...(deps.additionalPermittedHosts !== undefined
              ? { additionalPermittedHosts: deps.additionalPermittedHosts }
              : {}),
          });
          conversions.push(conversion);
          if (conversion.status === 'converted') {
            status = 'signed_order_verified';
            seatOccupied = conversion.incumbentRemainsOnScreen;
          } else {
            reviewRequired = true;
            reviewReason = conversion.reason;
            seatOccupied = true;
          }
        }
      } else {
        // Default daily planning/record mode records the due check without mutating seat state.
        checkedCount += 1;
        lastCheck = ctx.now.toISOString();
      }
    }

    nextRecords.push(
      SpecialWatchRecordSchema.parse({
        id: item.entry.id,
        state: item.entry.state,
        seat: item.entry.seat,
        office_type_id: item.entry.office_type_id,
        district_key: item.entry.district_key,
        seat_label: item.entry.seat_label,
        contingent: item.entry.contingent,
        contingent_on: item.entry.contingent_on,
        permitted_publisher: item.permittedPublisher,
        order_source_url: item.entry.order_source_url,
        order_source_access: item.entry.order_source_access,
        watch_from: item.entry.watch_from,
        watch_to: item.entry.watch_to,
        last_comparable_check_at: lastCheck,
        signed_order_status: status,
        seat_occupied: seatOccupied,
        review_required: reviewRequired,
        review_reason: reviewReason,
      }),
    );
  }

  const state = SpecialWatchStateFileSchema.parse({
    version: 1,
    updated_at: ctx.now.toISOString(),
    records: nextRecords.sort((a, b) => byteOrder(a.state, b.state) || byteOrder(a.id, b.id)),
  });

  if (!ctx.bucket.dryRun) {
    await writeSpecialWatchState(ctx.bucket, state);
  }

  ctx.log.info('filings.special_watch_done', {
    total: plan.length,
    checked: checkedCount,
    manualReview: manualReviewCount,
    expiredInReview: expiredInReviewCount,
    conversions: conversions.length,
  });

  return {
    generatedAt: ctx.now.toISOString(),
    totalWatches: plan.length,
    plan,
    checkedCount,
    manualReviewCount,
    expiredInReviewCount,
    conversions,
    createdVacancies: [],
    createdElectionsByWatchAlone: [],
    state,
  };
}
