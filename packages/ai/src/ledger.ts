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
export const LEDGER_LINES = [
  'pages',
  'labels',
  'donors',
  'minutes',
  'summaries',
  'escalation',
] as const;
export type LedgerLine = (typeof LEDGER_LINES)[number];
/** The lines with a sub-cap of their own inside the pipeline's share. */
type SubCapLine = Exclude<LedgerLine, 'pages'>;
/** Why a reservation was refused: the pipeline's share, or the sub-cap of its line. */
export type ReserveRefusal =
  | 'share_exhausted'
  | 'labels_exhausted'
  | 'donors_exhausted'
  | 'minutes_exhausted'
  | 'summaries_exhausted'
  | 'escalation_exhausted'
  | 'escalation_daily_exhausted';
export type ReserveResult<R extends ReserveRefusal = ReserveRefusal> =
  | { readonly ok: true; readonly reservationId: string }
  | { readonly ok: false; readonly reason: R };
/** An entry written before the line existed reads as `pages`. */
const LineSchema = z.enum(LEDGER_LINES).default('pages');

/** The API key slot in the two-key pool (1 or 2). Missing on legacy entries means 1. */
export const AI_KEY_SLOTS = [1, 2] as const;
export type AiKeySlot = (typeof AI_KEY_SLOTS)[number];
const KeySlotSchema = z.union([z.literal(1), z.literal(2)]);

export const ReserveEntrySchema = z.strictObject({
  kind: z.literal('reserve'),
  reservation_id: z.uuid(),
  custom_id: z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/),
  batch_id: z.string().min(1).max(100).nullable(),
  micro_usd: z.int().min(0),
  line: LineSchema,
  model: z.string().min(1).max(100).optional(),
  key: KeySlotSchema.optional(),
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
  model: z.string().min(1).max(100).optional(),
  key: KeySlotSchema.optional(),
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

/** The API key slot of a ledger entry; legacy entries without `key` count toward key 1. */
export function entryKey(entry: { readonly key?: AiKeySlot | undefined }): AiKeySlot {
  return entry.key ?? 1;
}

/**
 * Settled micro_usd plus open-reservation micro_usd for a single API key (1 or 2) over one
 * month's ledger objects. Entries without `key` count toward key 1; settles without `key` inherit
 * their reservation's key when present in `objects`.
 */
export function keyMonthState(objects: readonly LedgerObject[], key: AiKeySlot): MonthState {
  const reserveKeys = new Map<string, AiKeySlot>();
  for (const object of objects) {
    for (const entry of object.entries) {
      if (entry.kind === 'reserve' && !reserveKeys.has(entry.reservation_id)) {
        reserveKeys.set(entry.reservation_id, entryKey(entry));
      }
    }
  }
  let settledMicroUsd = 0;
  for (const object of objects) {
    for (const entry of object.entries) {
      if (entry.kind !== 'settle') continue;
      const attributedKey = entry.key ?? reserveKeys.get(entry.reservation_id) ?? 1;
      if (attributedKey === key) {
        settledMicroUsd += entry.micro_usd;
      }
    }
  }
  let reservedMicroUsd = 0;
  for (const entry of openReservations(objects).values()) {
    if (entryKey(entry) === key) {
      reservedMicroUsd += entry.micro_usd;
    }
  }
  return { settledMicroUsd, reservedMicroUsd };
}

/**
 * Settled micro_usd plus open-reservation micro_usd attributed to a single UTC day (`YYYY-MM-DD`).
 * A settle whose reservation appears in `objects` counts on its reservation's UTC day so that a
 * batch created on day 1 and settled on day 2 charges day 1's daily ceiling rather than day 2's.
 */
export function dayState(
  objects: readonly LedgerObject[],
  day: string,
  line?: LedgerLine,
): MonthState {
  const reserveDays = new Map<string, string>();
  for (const object of objects) {
    const objectDay = object.created_at.slice(0, 10);
    for (const entry of object.entries) {
      if (entry.kind === 'reserve' && !reserveDays.has(entry.reservation_id)) {
        reserveDays.set(entry.reservation_id, objectDay);
      }
    }
  }
  let settledMicroUsd = 0;
  for (const object of objects) {
    const objectDay = object.created_at.slice(0, 10);
    for (const entry of object.entries) {
      if (entry.kind !== 'settle' || (line !== undefined && entry.line !== line)) {
        continue;
      }
      const attributedDay = reserveDays.get(entry.reservation_id) ?? objectDay;
      if (attributedDay === day) {
        settledMicroUsd += entry.micro_usd;
      }
    }
  }
  let reservedMicroUsd = 0;
  for (const entry of openReservations(objects).values()) {
    if (
      (line === undefined || entry.line === line) &&
      reserveDays.get(entry.reservation_id) === day
    ) {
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
  escalation: 'escalation_exhausted',
};

/**
 * One run's ledger writes. The session never throws for a refusal: it returns share_exhausted (the
 * pipeline's share, every line) or the line's sub-cap refusal and the caller stops or defers. A
 * settle of a reservation made by an earlier run raises the settled amount and leaves this
 * session's reserved figure as it was, so its later checks err on the side of refusing.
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
  readonly #escalationDaily: SubCap;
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
    /** The monthly `escalation` sub-cap; null or absent refuses every `escalation` reservation. */
    readonly escalationCapMicroUsd?: number | null;
    /** The month's `escalation` line state (monthState(objects, 'escalation')); absent reads as none. */
    readonly escalationState?: MonthState;
    /** The daily `escalation` sub-cap; null or absent disables the separate daily ceiling. */
    readonly escalationDailyCapMicroUsd?: number | null;
    /** The UTC day's `escalation` line state (dayState(objects, today, 'escalation')). */
    readonly escalationDailyState?: MonthState;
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
      escalation: {
        cap: opts.escalationCapMicroUsd ?? null,
        settled: opts.escalationState?.settledMicroUsd ?? 0,
        reserved: opts.escalationState?.reservedMicroUsd ?? 0,
      },
    };
    this.#escalationDaily = {
      cap: opts.escalationDailyCapMicroUsd ?? null,
      settled: opts.escalationDailyState?.settledMicroUsd ?? 0,
      reserved: opts.escalationDailyState?.reservedMicroUsd ?? 0,
    };
  }

  /**
   * Refuses with share_exhausted when settled + reserved of every line + this would exceed the cap;
   * then enforces the sub-cap of the requested line (including both monthly and daily ceilings for
   * `escalation`).
   */
  reserve(
    customId: string,
    microUsd: number,
    line?: 'pages',
    model?: string,
    key?: AiKeySlot,
  ): ReserveResult<'share_exhausted'>;
  reserve(
    customId: string,
    microUsd: number,
    line: 'labels',
    model?: string,
    key?: AiKeySlot,
  ): ReserveResult<'share_exhausted' | 'labels_exhausted'>;
  reserve(
    customId: string,
    microUsd: number,
    line: 'donors',
    model?: string,
    key?: AiKeySlot,
  ): ReserveResult<'share_exhausted' | 'donors_exhausted'>;
  reserve(
    customId: string,
    microUsd: number,
    line: 'minutes',
    model?: string,
    key?: AiKeySlot,
  ): ReserveResult<'share_exhausted' | 'minutes_exhausted'>;
  reserve(
    customId: string,
    microUsd: number,
    line: 'summaries',
    model?: string,
    key?: AiKeySlot,
  ): ReserveResult<'share_exhausted' | 'summaries_exhausted'>;
  reserve(
    customId: string,
    microUsd: number,
    line: 'escalation',
    model?: string,
    key?: AiKeySlot,
  ): ReserveResult<'share_exhausted' | 'escalation_exhausted' | 'escalation_daily_exhausted'>;
  reserve(
    customId: string,
    microUsd: number,
    line: LedgerLine,
    model?: string,
    key?: AiKeySlot,
  ): ReserveResult;
  reserve(
    customId: string,
    microUsd: number,
    line: LedgerLine = 'pages',
    model?: string,
    key?: AiKeySlot,
  ): ReserveResult {
    assertMicroUsd(microUsd);
    if (this.#settledMicroUsd + this.#reservedMicroUsd + microUsd > this.#cap) {
      return { ok: false, reason: 'share_exhausted' };
    }
    if (line !== 'pages') {
      const sub = this.#subCaps[line];
      if (sub.cap === null || sub.settled + sub.reserved + microUsd > sub.cap) {
        return { ok: false, reason: EXHAUSTED[line] };
      }
      if (
        line === 'escalation' &&
        this.#escalationDaily.cap !== null &&
        this.#escalationDaily.settled + this.#escalationDaily.reserved + microUsd >
          this.#escalationDaily.cap
      ) {
        return { ok: false, reason: 'escalation_daily_exhausted' };
      }
    }
    return {
      ok: true,
      reservationId: this.#addReserve(customId, null, microUsd, line, model, key),
    };
  }

  assignBatch(reservationIds: readonly string[], batchId: string): void {
    for (const id of reservationIds) {
      this.#ownReserve(id).batch_id = batchId;
    }
  }

  /** Tags open reservations of this session with the API key slot that owns them. */
  assignKey(reservationIds: readonly string[], key: AiKeySlot): void {
    for (const id of reservationIds) {
      this.#ownReserve(id).key = key;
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
        if (entry.line === 'escalation') {
          this.#escalationDaily.reserved -= entry.micro_usd;
        }
      }
    }
  }

  /**
   * Replaces a reservation with its cost; failed batch items settle at 0. The settle takes the
   * line of its reservation: copied from this session's reservation, or for one made by an earlier
   * run the `line` the caller read from it.
   */
  settle(
    reservationId: string,
    cost: { readonly microUsd: number; readonly usage: AiUsage },
    line: LedgerLine = 'pages',
    model?: string,
    key?: AiKeySlot,
  ): void {
    assertMicroUsd(cost.microUsd);
    if (this.#settled.has(reservationId)) {
      throw new Error('A reservation is settled once');
    }
    this.#settled.add(reservationId);
    const own = this.#reserves.get(reservationId);
    const settledLine = own ? own.line : line;
    const settledModel = model ?? own?.model;
    const settledKey = key ?? own?.key;
    if (own) {
      this.#reservedMicroUsd -= own.micro_usd;
      if (own.line !== 'pages') {
        this.#subCaps[own.line].reserved -= own.micro_usd;
        if (own.line === 'escalation') {
          this.#escalationDaily.reserved -= own.micro_usd;
        }
      }
    }
    this.#settledMicroUsd += cost.microUsd;
    if (settledLine !== 'pages') {
      this.#subCaps[settledLine].settled += cost.microUsd;
      if (settledLine === 'escalation') {
        this.#escalationDaily.settled += cost.microUsd;
      }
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
      ...(settledModel === undefined ? {} : { model: settledModel }),
      ...(settledKey === undefined ? {} : { key: settledKey }),
    });
  }

  /** Records a reservation found missing at collect: the spend is already committed, so no cap check. */
  recordReserve(
    customId: string,
    batchId: string,
    microUsd: number,
    line: LedgerLine = 'pages',
    model?: string,
    key?: AiKeySlot,
  ): string {
    assertMicroUsd(microUsd);
    return this.#addReserve(customId, batchId, microUsd, line, model, key);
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
    model?: string,
    key?: AiKeySlot,
  ): string {
    const reservationId = this.#newId();
    const entry: MutableReserve = {
      kind: 'reserve',
      reservation_id: reservationId,
      custom_id: customId,
      batch_id: batchId,
      micro_usd: microUsd,
      line,
      ...(model === undefined ? {} : { model }),
      ...(key === undefined ? {} : { key }),
    };
    this.#entries.push(entry);
    this.#reserves.set(reservationId, entry);
    this.#reservedMicroUsd += microUsd;
    if (line !== 'pages') {
      this.#subCaps[line].reserved += microUsd;
      if (line === 'escalation') {
        this.#escalationDaily.reserved += microUsd;
      }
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
