// Morning gap check for sequentially numbered state roll calls across the 13 states whose official
// roll calls carry sequential numbers per chamber. Explicitly honors Rhode Island and Delaware
// continuing their sequence numbers across January rather than restarting at 1 each calendar year.
import { IsoDateSchema, IsoInstantSchema, StateCodeSchema } from '@citizenrun/shared';
import { z } from 'zod';
import { BucketJsonError, RECORDS_PREFIXES } from '../lib/bucket.ts';
import type { RunContext } from '../lib/runner.ts';
import { writeRecordsState } from './io.ts';

/**
 * The 13 states whose chambers assign sequential roll-call numbers.
 * Alphabetical two-letter codes.
 */
export const SEQUENTIALLY_NUMBERED_STATES = [
  'CT',
  'DE',
  'IL',
  'KY',
  'MD',
  'NC',
  'NE',
  'PA',
  'RI',
  'SC',
  'TX',
  'WI',
  'WV',
] as const;
export type SequentiallyNumberedState = (typeof SEQUENTIALLY_NUMBERED_STATES)[number];

const NUMBERED_STATE_SET: ReadonlySet<string> = new Set(SEQUENTIALLY_NUMBERED_STATES);

/**
 * States whose roll-call numbers do NOT restart at 1 in January across a biennial session:
 * Rhode Island and Delaware continue numbering across the year boundary and only restart when a
 * new General Assembly / legislative session begins.
 */
export const CONTINUOUS_JANUARY_NUMBERING_STATES: ReadonlySet<string> = new Set(['DE', 'RI']);

/** Bucket key storing the last seen roll-call number per chamber. */
export const ROLL_CALL_NUMBERS_KEY = `${RECORDS_PREFIXES.state}roll-call-numbers.json`;

export const ChamberNumberStateSchema = z.strictObject({
  state: StateCodeSchema,
  chamber: z.string().min(1).max(80),
  sessionId: z.string().min(1).max(80),
  year: z.int().min(2000).max(2100),
  lastNumber: z.int().min(0),
  lastVoteDate: IsoDateSchema.nullable(),
  updatedAt: IsoInstantSchema,
});
export type ChamberNumberState = z.infer<typeof ChamberNumberStateSchema>;

export const RollCallNumbersStateSchema = z.strictObject({
  updatedAt: IsoInstantSchema,
  chambers: z.record(z.string().min(1).max(80), ChamberNumberStateSchema),
});
export type RollCallNumbersState = z.infer<typeof RollCallNumbersStateSchema>;

/** True when `state` is one of the 13 sequentially numbered roll-call states. */
export function isSequentiallyNumberedState(state: string): state is SequentiallyNumberedState {
  return NUMBERED_STATE_SET.has(state);
}

/**
 * True when `state` restarts its roll-call sequence at 1 in a new calendar year (January).
 * Rhode Island and Delaware do NOT restart in January; the other 11 numbered states do.
 */
export function restartsNumbersInJanuary(state: string): boolean {
  return !CONTINUOUS_JANUARY_NUMBERING_STATES.has(state);
}

export type NumberedRollCallRowLike = {
  readonly number?: number | string | null;
  readonly identifier?: string | null;
  readonly source_url?: string | null;
  readonly source_key?: string | null;
};

/**
 * Extracts a positive integer roll-call sequence number from a row's explicit number, identifier,
 * or official roll-call URL (e.g. `Roll Call #42`, `RCS 12`, `serialnumber=48`, `00123.pdf`,
 * `RollCallVoteTranscript-2025-S-697.html`). Returns null when none can be read safely.
 */
export function extractRollCallNumber(row: NumberedRollCallRowLike): number | null {
  if (typeof row.number === 'number' && Number.isInteger(row.number) && row.number > 0) {
    return row.number;
  }
  if (typeof row.number === 'string' && /^[1-9]\d{0,5}$/u.test(row.number.trim())) {
    return Number(row.number.trim());
  }
  const idText = row.identifier ?? '';
  const idMatch =
    /\b(?:roll\s*call|rc|rcs|vote|seq|sequence)\s*(?:#|no\.?|num\.?)?\s*0*([1-9]\d{0,5})\b/iu.exec(
      idText,
    ) ?? /^#?0*([1-9]\d{0,5})$/u.exec(idText.trim());
  if (idMatch?.[1] !== undefined) {
    return Number(idMatch[1]);
  }
  const url = row.source_url ?? '';
  const urlMatch =
    /[?&](?:serialnumber|rollcall|rc|voteid|votenum|seq)=0*([1-9]\d{0,5})\b/iu.exec(url) ??
    /\/(?:votes?\/[a-z]+\/|rollcall[^/]*[-_/])0*([1-9]\d{0,5})(?:\.[a-z0-9]+)?$/iu.exec(url) ??
    /-([HS])-0*([1-9]\d{0,5})\.html$/iu.exec(url);
  const rawUrlNum = urlMatch?.[2] ?? urlMatch?.[1];
  if (rawUrlNum !== undefined) {
    return Number(rawUrlNum);
  }
  return null;
}

export type ChamberGapCheckInput = {
  readonly state: string;
  readonly chamber: string;
  readonly sessionId: string;
  /** Calendar year of the current check (e.g. 2027). */
  readonly year: number;
  /** Previously recorded state for this chamber, if any. */
  readonly previous?: ChamberNumberState | null;
  /** Positive roll-call numbers observed for this chamber in the current window/session. */
  readonly observedNumbers: readonly number[];
  /** Scheduled floor days that have elapsed and should have produced at least one roll call. */
  readonly floorDays?: readonly string[];
  /** Dates on which at least one roll call was recorded for this chamber. */
  readonly rollCallDates?: readonly string[];
  /** Current day (ISO `YYYY-MM-DD`) used to filter elapsed floor days. */
  readonly today?: string;
};

export type ChamberRollCallGap = {
  readonly state: string;
  readonly chamber: string;
  readonly sessionId: string;
  readonly year: number;
  readonly restarted: boolean;
  readonly expectedStart: number;
  readonly highestNumber: number;
  readonly missingNumbers: readonly number[];
  readonly floorDaysWithoutCalls: readonly string[];
  readonly alarm: boolean;
  readonly reasons: readonly ('skipped_roll_call_number' | 'floor_day_without_roll_call')[];
};

/**
 * Checks one chamber's observed roll-call numbers for skipped numbers and silent floor days.
 * - For Rhode Island (`RI`) and Delaware (`DE`), a January calendar-year rollover within the same
 *   session/biennium does NOT reset numbering to 1; numbering continues from `previous.lastNumber + 1`.
 *   Numbering resets to 1 only when `sessionId` changes (e.g. new General Assembly).
 * - For the other 11 numbered states, either a new `sessionId` OR a new calendar year (`year > previous.year`)
 *   restarts expected numbering at 1.
 */
export function detectChamberRollCallGaps(input: ChamberGapCheckInput): ChamberRollCallGap {
  const uniqueNumbers = [
    ...new Set(input.observedNumbers.filter((n) => Number.isInteger(n) && n > 0)),
  ].sort((a, b) => a - b);

  const prev = input.previous ?? null;
  let restarted = false;
  let expectedStart = 1;

  if (prev !== null) {
    const sessionChanged = prev.sessionId !== input.sessionId;
    const yearRolledOver = input.year > prev.year;
    if (sessionChanged) {
      restarted = true;
      expectedStart = 1;
    } else if (yearRolledOver && restartsNumbersInJanuary(input.state)) {
      restarted = true;
      expectedStart = 1;
    } else {
      restarted = false;
      expectedStart = prev.lastNumber + 1;
    }
  }

  const missingNumbers: number[] = [];
  if (uniqueNumbers.length > 0) {
    const observedSet = new Set(uniqueNumbers);
    const highest = uniqueNumbers.at(-1) ?? 0;
    const floorStart =
      prev === null || restarted ? 1 : Math.min(expectedStart, uniqueNumbers[0] ?? expectedStart);
    for (let n = floorStart; n <= highest; n += 1) {
      if (!observedSet.has(n)) {
        missingNumbers.push(n);
      }
    }
  }

  const callDateSet = new Set(input.rollCallDates ?? []);
  const floorDaysWithoutCalls = (input.floorDays ?? [])
    .filter(
      (day) => (input.today === undefined ? true : day < input.today) && !callDateSet.has(day),
    )
    .sort();

  const reasons: ('skipped_roll_call_number' | 'floor_day_without_roll_call')[] = [];
  if (missingNumbers.length > 0) reasons.push('skipped_roll_call_number');
  if (floorDaysWithoutCalls.length > 0) reasons.push('floor_day_without_roll_call');

  const prevLast = prev !== null && !restarted ? prev.lastNumber : 0;
  const highestNumber = Math.max(prevLast, uniqueNumbers.at(-1) ?? 0);

  return {
    state: input.state,
    chamber: input.chamber,
    sessionId: input.sessionId,
    year: input.year,
    restarted,
    expectedStart,
    highestNumber,
    missingNumbers,
    floorDaysWithoutCalls,
    alarm: reasons.length > 0,
    reasons,
  };
}

export type RollCallGapsSummary = {
  readonly results: readonly ChamberRollCallGap[];
  readonly alarms: readonly ChamberRollCallGap[];
  readonly alarm: boolean;
  readonly nextState: RollCallNumbersState;
};

/** Stable storage key combining state and chamber so identical chamber labels never collide across states. */
export function chamberNumberKey(state: string, chamber: string): string {
  return `${state.toUpperCase()}:${chamber}`;
}

/** Evaluates numbered roll-call gaps across chambers and computes the next persisted cursor state. */
export function evaluateNumberedRollCallGaps(
  inputs: readonly ChamberGapCheckInput[],
  priorState: RollCallNumbersState | null,
  nowIso: string,
): RollCallGapsSummary {
  const nextChambers: Record<string, ChamberNumberState> = { ...(priorState?.chambers ?? {}) };
  const results: ChamberRollCallGap[] = [];

  for (const input of inputs) {
    if (!isSequentiallyNumberedState(input.state)) continue;
    const key = chamberNumberKey(input.state, input.chamber);
    const legacy = priorState?.chambers[input.chamber];
    const priorForChamber =
      priorState?.chambers[key] ?? (legacy?.state === input.state ? legacy : null);
    const previous = input.previous !== undefined ? input.previous : priorForChamber;
    const result = detectChamberRollCallGaps({ ...input, previous });
    results.push(result);

    const lastDate =
      [...(input.rollCallDates ?? [])].sort().at(-1) ?? previous?.lastVoteDate ?? null;
    nextChambers[key] = {
      state: input.state,
      chamber: input.chamber,
      sessionId: input.sessionId,
      year: input.year,
      lastNumber: result.highestNumber,
      lastVoteDate: lastDate,
      updatedAt: nowIso,
    };
  }

  const alarms = results.filter((r) => r.alarm);
  return {
    results,
    alarms,
    alarm: alarms.length > 0,
    nextState: {
      updatedAt: nowIso,
      chambers: nextChambers,
    },
  };
}

/** Reads the persisted roll-call numbers cursor from storage, or null when absent or unreadable. */
export async function readRollCallNumbersState(
  ctx: RunContext,
): Promise<RollCallNumbersState | null> {
  try {
    return await ctx.bucket.getJson(ROLL_CALL_NUMBERS_KEY, RollCallNumbersStateSchema);
  } catch (error) {
    if (!(error instanceof BucketJsonError)) throw error;
    ctx.log.warn('records.roll_call_numbers_unreadable', {});
    return null;
  }
}

/** Persists the updated roll-call numbers state to storage. */
export async function writeRollCallNumbersState(
  ctx: RunContext,
  state: RollCallNumbersState,
): Promise<void> {
  await writeRecordsState(ctx, ROLL_CALL_NUMBERS_KEY, [state], RollCallNumbersStateSchema);
}
