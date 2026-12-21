/**
 * The pure reserve-then-settle ledger (D-072, D-283): every call reserves its worst case first and
 * is refused when settled plus reserved plus this call would pass the share; a settle replaces the
 * reservation with the cost from usage. Amounts are integer micro-USD.
 */
import { IsoInstantSchema } from '@citizenrun/shared';
import { z } from 'zod';
import type { AiUsage } from '../pricing.ts';

export const LEDGER_WORKFLOWS = [
  'ai-submit',
  'ai-collect',
  'phrases-draft',
  'field-reports',
  'ai-calibrate',
  'spike-labels',
  'spike-donors',
  'summary-measure',
] as const;
export type LedgerWorkflow = (typeof LEDGER_WORKFLOWS)[number];

/**
 * The lines of the pipeline's share: pages, the `labels` sub-cap inside it (L-15), the `donors`
 * sub-cap inside it (D-946), the `minutes` sub-cap of the two minutes passes (D-942 O-Q) and the
 * `summaries` sub-cap of the position summaries (D-943).
 */
export const LEDGER_LINES = ['pages', 'labels', 'donors', 'minutes', 'summaries'] as const;
export type LedgerLine = (typeof LEDGER_LINES)[number];
/** The lines with a sub-cap of their own inside the pipeline's share. */
type SubCapLine = Exclude<LedgerLine, 'pages'>;
/** Why a reservation was refused: the pipeline's share, or the sub-cap of its line. */
export type ReserveRefusal =
  | 'share_exhausted'
  | 'labels_exhausted'
  | 'donors_exhausted'
  | 'minutes_exhausted'
  | 'summaries_exhausted';
export type ReserveResult<R extends ReserveRefusal = ReserveRefusal> =
  | { readonly ok: true; readonly reservationId: string }
  | { readonly ok: false; readonly reason: R };
/** An entry written before the line existed reads as `pages`. */
const LineSchema = z.enum(LEDGER_LINES).default('pages');

export const ReserveEntrySchema = z.strictObject({
  kind: z.literal('reserve'),
  reservation_id: z.uuid(),
  custom_id: z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/),
  batch_id: z.string().min(1).max(100).nullable(),
  micro_usd: z.int().min(0),
  line: LineSchema,
});
export const SettleEntrySchema = z.strictObject({
  kind: z.literal('settle'),
  reservation_id: z.uuid(),
  micro_usd: z.int().min(0),
  input_tokens: z.int().min(0),
  output_tokens: z.int().min(0),
  cache_read_tokens: z.int().min(0),
  cache_write_tokens: z.int().min(0),
  line: LineSchema,
});
export const LedgerObjectSchema = z.strictObject({
  run_id: z.string().min(1).max(60),
  workflow: z.enum(LEDGER_WORKFLOWS),
  created_at: IsoInstantSchema,
  entries: z
    .array(z.discriminatedUnion('kind', [ReserveEntrySchema, SettleEntrySchema]))
    .max(200_000),
});
export type ReserveEntry = z.infer<typeof ReserveEntrySchema>;
export type SettleEntry = z.infer<typeof SettleEntrySchema>;
export type LedgerObject = z.infer<typeof LedgerObjectSchema>;
export type MonthState = { readonly settledMicroUsd: number; readonly reservedMicroUsd: number };

/** Reservations with no settle entry in the same set of objects, by reservation id. */
export function openReservations(
  objects: readonly LedgerObject[],
): ReadonlyMap<string, ReserveEntry> {
  const settled = new Set<string>();
  const reserves = new Map<string, ReserveEntry>();
  for (const object of objects) {
    for (const entry of object.entries) {
      if (entry.kind === 'settle') {
        settled.add(entry.reservation_id);
      } else if (!reserves.has(entry.reservation_id)) {
        reserves.set(entry.reservation_id, entry);
      }
    }
  }
  for (const id of settled) {
    reserves.delete(id);
  }
  return reserves;
}

/**
 * Settled micro_usd plus the micro_usd of reservations with no settle entry, over one month's
 * objects: of every line, or of one line when `line` is given.
 */
export function monthState(objects: readonly LedgerObject[], line?: LedgerLine): MonthState {
  let settledMicroUsd = 0;
  for (const object of objects) {
    for (const entry of object.entries) {
      if (entry.kind === 'settle' && (line === undefined || entry.line === line)) {
        settledMicroUsd += entry.micro_usd;
      }
    }
  }
  let reservedMicroUsd = 0;
  for (const entry of openReservations(objects).values()) {
    if (line === undefined || entry.line === line) {
      reservedMicroUsd += entry.micro_usd;
    }
  }
  return { settledMicroUsd, reservedMicroUsd };
}

/** A budget in US dollars as micro-USD. */
export function shareMicroUsd(budgetUsd: number): number {
  return Math.round(budgetUsd * 1_000_000);
}

function assertMicroUsd(microUsd: number): void {
  if (!Number.isSafeInteger(microUsd) || microUsd < 0) {
    throw new RangeError('An amount must be a non-negative integer of micro-USD');
  }
}

type MutableReserve = { -readonly [K in keyof ReserveEntry]: ReserveEntry[K] };
type SessionEntry = MutableReserve | SettleEntry;
type SubCap = { readonly cap: number | null; settled: number; reserved: number };

const EXHAUSTED: { readonly [L in SubCapLine]: ReserveRefusal } = {
  labels: 'labels_exhausted',
  donors: 'donors_exhausted',
  minutes: 'minutes_exhausted',
  summaries: 'summaries_exhausted',
};

/**
 * One run's ledger writes. The session never throws for a refusal: it returns share_exhausted (the
 * pipeline's share, every line), labels_exhausted (the `labels` sub-cap), donors_exhausted (the
 * `donors` sub-cap) or minutes_exhausted (the `minutes` sub-cap) and the caller stops. A settle of
 * a reservation made by an earlier run raises the settled amount and leaves this session's
 * reserved figure as it was, so its later checks err on the side of refusing.
 */
export class LedgerSession {
  readonly #runId: string;
  readonly #workflow: LedgerWorkflow;
  readonly #now: Date;
  readonly #cap: number;
  readonly #newId: () => string;
  readonly #entries: SessionEntry[] = [];
  readonly #reserves = new Map<string, MutableReserve>();
  readonly #settled = new Set<string>();
  readonly #subCaps: { readonly [L in SubCapLine]: SubCap };
  #settledMicroUsd: number;
  #reservedMicroUsd: number;

  constructor(opts: {
    readonly runId: string;
    readonly workflow: LedgerWorkflow;
    readonly now: Date;
    readonly capMicroUsd: number;
    readonly state: MonthState;
    /** The `labels` sub-cap; null refuses every `labels` reservation. */
    readonly labelsCapMicroUsd: number | null;
    /** The month's `labels` line state (monthState(objects, 'labels')). */
    readonly labelsState: MonthState;
    /** The `donors` sub-cap (D-946); null or absent refuses every `donors` reservation. */
    readonly donorsCapMicroUsd?: number | null;
    /** The month's `donors` line state (monthState(objects, 'donors')); absent reads as empty. */
    readonly donorsState?: MonthState;
    /** The `minutes` sub-cap; null or absent refuses every `minutes` reservation. */
    readonly minutesCapMicroUsd?: number | null;
    /** The month's `minutes` line state (monthState(objects, 'minutes')); absent reads as none. */
    readonly minutesState?: MonthState;
    /** The `summaries` sub-cap (D-943); null or absent refuses every `summaries` reservation. */
    readonly summariesCapMicroUsd?: number | null;
    /** The month's `summaries` line state (monthState(objects, 'summaries')); absent reads as none. */
    readonly summariesState?: MonthState;
    readonly newId: () => string;
  }) {
    this.#runId = opts.runId;
    this.#workflow = opts.workflow;
    this.#now = opts.now;
    this.#cap = opts.capMicroUsd;
    this.#newId = opts.newId;
    this.#settledMicroUsd = opts.state.settledMicroUsd;
    this.#reservedMicroUsd = opts.state.reservedMicroUsd;
    this.#subCaps = {
      labels: {
        cap: opts.labelsCapMicroUsd,
        settled: opts.labelsState.settledMicroUsd,
        reserved: opts.labelsState.reservedMicroUsd,
      },
      donors: {
        cap: opts.donorsCapMicroUsd ?? null,
        settled: opts.donorsState?.settledMicroUsd ?? 0,
        reserved: opts.donorsState?.reservedMicroUsd ?? 0,
      },
      minutes: {
        cap: opts.minutesCapMicroUsd ?? null,
        settled: opts.minutesState?.settledMicroUsd ?? 0,
        reserved: opts.minutesState?.reservedMicroUsd ?? 0,
      },
      summaries: {
        cap: opts.summariesCapMicroUsd ?? null,
        settled: opts.summariesState?.settledMicroUsd ?? 0,
        reserved: opts.summariesState?.reservedMicroUsd ?? 0,
      },
    };
  }

  /**
   * Refuses with share_exhausted when settled + reserved of every line + this would exceed the cap
   * (D-283, checked first); then a `labels` reservation with labels_exhausted when the line's
   * settled + reserved + this would exceed the labels cap (L-15), a `donors` reservation with
   * donors_exhausted when the line's would exceed the donors cap (D-946), a `minutes` one with
   * minutes_exhausted against the minutes cap (D-942 O-Q), and a `summaries` one with
   * summaries_exhausted against the summaries cap (D-943).
   */
  reserve(customId: string, microUsd: number, line?: 'pages'): ReserveResult<'share_exhausted'>;
  reserve(
    customId: string,
    microUsd: number,
    line: 'labels',
  ): ReserveResult<'share_exhausted' | 'labels_exhausted'>;
  reserve(
    customId: string,
    microUsd: number,
    line: 'donors',
  ): ReserveResult<'share_exhausted' | 'donors_exhausted'>;
  reserve(
    customId: string,
    microUsd: number,
    line: 'minutes',
  ): ReserveResult<'share_exhausted' | 'minutes_exhausted'>;
  reserve(
    customId: string,
    microUsd: number,
    line: 'summaries',
  ): ReserveResult<'share_exhausted' | 'summaries_exhausted'>;
  reserve(customId: string, microUsd: number, line: LedgerLine): ReserveResult;
  reserve(customId: string, microUsd: number, line: LedgerLine = 'pages'): ReserveResult {
    assertMicroUsd(microUsd);
    if (this.#settledMicroUsd + this.#reservedMicroUsd + microUsd > this.#cap) {
      return { ok: false, reason: 'share_exhausted' };
    }
    if (line !== 'pages') {
      const sub = this.#subCaps[line];
      if (sub.cap === null || sub.settled + sub.reserved + microUsd > sub.cap) {
        return { ok: false, reason: EXHAUSTED[line] };
      }
    }
    return { ok: true, reservationId: this.#addReserve(customId, null, microUsd, line) };
  }

  assignBatch(reservationIds: readonly string[], batchId: string): void {
    for (const id of reservationIds) {
      this.#ownReserve(id).batch_id = batchId;
    }
  }

  /** Removes reservations whose batch was never created; they are not written. */
  drop(reservationIds: readonly string[]): void {
    for (const id of reservationIds) {
      const entry = this.#ownReserve(id);
      if (this.#settled.has(id)) {
        throw new Error('A settled reservation cannot be dropped');
      }
      this.#reserves.delete(id);
      this.#entries.splice(this.#entries.indexOf(entry), 1);
      this.#reservedMicroUsd -= entry.micro_usd;
      if (entry.line !== 'pages') {
        this.#subCaps[entry.line].reserved -= entry.micro_usd;
      }
    }
  }

  /**
   * Replaces a reservation with its cost; failed batch items settle at 0 (D-283). The settle takes
   * the line of its reservation: copied from this session's reservation, or for one made by an
   * earlier run the `line` the caller read from it.
   */
  settle(
    reservationId: string,
    cost: { readonly microUsd: number; readonly usage: AiUsage },
    line: LedgerLine = 'pages',
  ): void {
    assertMicroUsd(cost.microUsd);
    if (this.#settled.has(reservationId)) {
      throw new Error('A reservation is settled once');
    }
    this.#settled.add(reservationId);
    const own = this.#reserves.get(reservationId);
    const settledLine = own ? own.line : line;
    if (own) {
      this.#reservedMicroUsd -= own.micro_usd;
      if (own.line !== 'pages') {
        this.#subCaps[own.line].reserved -= own.micro_usd;
      }
    }
    this.#settledMicroUsd += cost.microUsd;
    if (settledLine !== 'pages') {
      this.#subCaps[settledLine].settled += cost.microUsd;
    }
    const usage = cost.usage;
    this.#entries.push({
      kind: 'settle',
      reservation_id: reservationId,
      micro_usd: cost.microUsd,
      input_tokens: usage.inputTokens,
      output_tokens: usage.outputTokens,
      cache_read_tokens: usage.cacheReadTokens,
      cache_write_tokens: usage.cacheWrite5mTokens + usage.cacheWrite1hTokens,
      line: settledLine,
    });
  }

  /** Records a reservation found missing at collect: the spend is already committed, so no cap check. */
  recordReserve(
    customId: string,
    batchId: string,
    microUsd: number,
    line: LedgerLine = 'pages',
  ): string {
    assertMicroUsd(microUsd);
    return this.#addReserve(customId, batchId, microUsd, line);
  }

  /** The run's ledger object, or null when there is no entry. */
  toObject(): LedgerObject | null {
    if (this.#entries.length === 0) {
      return null;
    }
    return LedgerObjectSchema.parse({
      run_id: this.#runId,
      workflow: this.#workflow,
      created_at: this.#now.toISOString(),
      entries: this.#entries.map((entry) => ({ ...entry })),
    });
  }

  #addReserve(
    customId: string,
    batchId: string | null,
    microUsd: number,
    line: LedgerLine,
  ): string {
    const reservationId = this.#newId();
    const entry: MutableReserve = {
      kind: 'reserve',
      reservation_id: reservationId,
      custom_id: customId,
      batch_id: batchId,
      micro_usd: microUsd,
      line,
    };
    this.#entries.push(entry);
    this.#reserves.set(reservationId, entry);
    this.#reservedMicroUsd += microUsd;
    if (line !== 'pages') {
      this.#subCaps[line].reserved += microUsd;
    }
    return reservationId;
  }

  #ownReserve(id: string): MutableReserve {
    const entry = this.#reserves.get(id);
    if (!entry) {
      throw new Error('No reservation of this session has that id');
    }
    return entry;
  }
}
