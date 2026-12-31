// Board-page freshness re-read clock and structured zero-PII board-page alarms.
// Schedules forced post-handover re-reads, post-seat-change checkpoints (+7d/+21d/+45d),
// and routine twice-yearly refreshes, and evaluates board-page freshness/layout/refusal alarms.
import { IsoDateSchema, SourceKeySchema, StateCodeSchema } from '@citizenrun/shared';
import { z } from 'zod';
import type { PageNameDiff } from './name-diff.ts';

/** Forced re-read cutoff for states whose early-January board rosters must be refreshed after handover. */
export const FORCED_REREAD_CUTOFF_DATE = '2027-01-05';

/** States requiring an immediate post-handover re-read if last checked before `FORCED_REREAD_CUTOFF_DATE`. */
export const FORCED_REREAD_STATES: ReadonlySet<string> = new Set(['MN', 'MI', 'OK', 'NJ', 'CO']);

/** Post-seat-change verification offsets in days after `seatChangeDay`. */
export const POST_SEAT_CHANGE_OFFSETS_DAYS = [7, 21, 45] as const;

/** Routine twice-a-year board-page refresh cadence in calendar days. */
export const ROUTINE_SEMIANNUAL_DAYS = 182;

/** Days after `seatChangeDay` with an unchanged content hash before emitting `stale_after_45_days`. */
export const STALE_AFTER_SEAT_CHANGE_DAYS = 45;

const DAY_MS = 86_400_000;

function addCalendarDays(isoDate: string, days: number): string {
  const parsed = IsoDateSchema.parse(isoDate);
  return new Date(Date.parse(`${parsed}T00:00:00.000Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

function isFireDistrictOfficeType(
  officeTypeId: string | null | undefined,
  officeTypeIds?: readonly string[] | null,
): boolean {
  const all = [...(officeTypeId ? [officeTypeId] : []), ...(officeTypeIds ?? [])];
  return all.some((id) => {
    const lower = id.trim().toLowerCase();
    return (
      lower === 'fire-district-board' ||
      lower.includes('fire-district') ||
      lower.includes('fire_district')
    );
  });
}

export type BodyReadScheduleInput = {
  /** ISO date (`YYYY-MM-DD`) of the last clean read, or null if never checked. */
  readonly lastCheckedOn: string | null;
  /** ISO date (`YYYY-MM-DD`) when the body's seats change hands (term start / turnover), or null. */
  readonly seatChangeDay: string | null;
  /** Two-letter state code. */
  readonly state: string;
  /** Primary office type id of the body (optional when `officeTypeIds` is provided). */
  readonly officeTypeId?: string | null;
  /** All office type ids of the body (optional). */
  readonly officeTypeIds?: readonly string[] | null;
  /** Current UTC ISO date (`YYYY-MM-DD`). */
  readonly today: string;
};

export type BodyReadScheduleReason =
  | 'never_checked'
  | 'forced_post_jan_reread'
  | 'post_seat_change_7d'
  | 'post_seat_change_21d'
  | 'post_seat_change_45d'
  | 'semiannual_refresh';

export type BodyReadScheduleDecision = {
  readonly nextReadOn: string;
  readonly due: boolean;
  readonly reason: BodyReadScheduleReason;
};

/**
 * Evaluates when a governing body's page should next be read and why:
 * 1. Forced re-read rule: if `lastCheckedOn < '2027-01-05'` (or null) and
 *    (`state` in MN, MI, OK, NJ, CO OR (`state === 'NY'` and fire district)),
 *    schedule immediate re-read (`today` once on/after `'2027-01-05'`, else `'2027-01-05'`).
 * 2. When `seatChangeDay` is set: schedule at `seatChangeDay + 7d`, `+ 21d`, and `+ 45d`
 *    (picking the next due milestone strictly after `lastCheckedOn`).
 * 3. Otherwise: twice a year (`lastCheckedOn + 182 days`), or immediately (`today`) if never checked.
 */
export function evaluateBodyReadSchedule(input: BodyReadScheduleInput): BodyReadScheduleDecision {
  const today = IsoDateSchema.parse(input.today);
  const state = input.state.trim().toUpperCase();
  const lastCheckedOn =
    input.lastCheckedOn === null ? null : IsoDateSchema.parse(input.lastCheckedOn.slice(0, 10));
  const seatChangeDay =
    input.seatChangeDay === null ? null : IsoDateSchema.parse(input.seatChangeDay.slice(0, 10));

  const qualifiesForForcedReread =
    FORCED_REREAD_STATES.has(state) ||
    (state === 'NY' && isFireDistrictOfficeType(input.officeTypeId, input.officeTypeIds));

  if (
    qualifiesForForcedReread &&
    (lastCheckedOn === null || lastCheckedOn < FORCED_REREAD_CUTOFF_DATE)
  ) {
    const nextReadOn = today >= FORCED_REREAD_CUTOFF_DATE ? today : FORCED_REREAD_CUTOFF_DATE;
    return {
      nextReadOn,
      due: nextReadOn <= today,
      reason: 'forced_post_jan_reread',
    };
  }

  if (seatChangeDay !== null) {
    const milestones: readonly {
      readonly days: number;
      readonly reason: BodyReadScheduleReason;
    }[] = [
      { days: 7, reason: 'post_seat_change_7d' },
      { days: 21, reason: 'post_seat_change_21d' },
      { days: 45, reason: 'post_seat_change_45d' },
    ];
    for (const milestone of milestones) {
      const targetDate = addCalendarDays(seatChangeDay, milestone.days);
      if (lastCheckedOn === null || lastCheckedOn < targetDate) {
        return {
          nextReadOn: targetDate,
          due: targetDate <= today,
          reason: milestone.reason,
        };
      }
    }
  }

  if (lastCheckedOn === null) {
    return {
      nextReadOn: today,
      due: true,
      reason: 'never_checked',
    };
  }

  const nextReadOn = addCalendarDays(lastCheckedOn, ROUTINE_SEMIANNUAL_DAYS);
  return {
    nextReadOn,
    due: nextReadOn <= today,
    reason: 'semiannual_refresh',
  };
}

/**
 * Computes the next ISO date (`YYYY-MM-DD`) on which a governing body's page should be re-read.
 */
export function computeNextBodyReadOn(input: BodyReadScheduleInput): string {
  return evaluateBodyReadSchedule(input).nextReadOn;
}

// ---------------------------------------------------------------------------------------------
// Structured zero-PII board-page alarms

export const BOARD_PAGE_ALARM_KINDS = [
  'stale_after_45_days',
  'half_names_gone',
  'host_refused',
] as const;
export type BoardPageAlarmKind = (typeof BOARD_PAGE_ALARM_KINDS)[number];

const SafeTokenSchema = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,119}$/u);

export const BoardPageAlarmSchema = z.strictObject({
  alarmId: SafeTokenSchema,
  state: StateCodeSchema,
  unitKey: SourceKeySchema,
  officeTypeId: SafeTokenSchema,
  kind: z.enum(BOARD_PAGE_ALARM_KINDS),
  detectedOn: IsoDateSchema,
  seatChangeDay: IsoDateSchema.nullable().optional(),
  lastCheckedOn: IsoDateSchema.nullable().optional(),
  oldNameCount: z.int().nonnegative().optional(),
  newNameCount: z.int().nonnegative().optional(),
  removedNameCount: z.int().nonnegative().optional(),
  refusalReason: SafeTokenSchema.nullable().optional(),
});
export type BoardPageAlarm = z.infer<typeof BoardPageAlarmSchema>;

export type BoardPageAlarmInput = {
  readonly state: string;
  readonly unitKey: string;
  readonly officeTypeId: string;
  readonly today: string;
  readonly seatChangeDay?: string | null;
  readonly lastCheckedOn?: string | null;
  readonly priorContentSha256?: string | null;
  readonly currentContentSha256?: string | null;
  readonly contentUnchanged?: boolean;
  readonly nameDiff?: Pick<
    PageNameDiff,
    'oldNames' | 'newNames' | 'removedNames' | 'halfNamesGone' | 'alarm'
  > | null;
  readonly refusalReason?: string | null;
};

/**
 * Emits structured zero-PII `BoardPageAlarm` records for:
 * - `stale_after_45_days`: `today >= seatChangeDay + 45d` and content hash unchanged since before handover;
 * - `half_names_gone`: >= 50% of previous roster names vanished (`oldCount >= 2 && removed / oldCount >= 0.5`);
 * - `host_refused`: host refused or challenged reads.
 */
export function evaluateBoardPageAlarms(input: BoardPageAlarmInput): BoardPageAlarm[] {
  const today = IsoDateSchema.parse(input.today);
  const state = StateCodeSchema.parse(input.state.trim().toUpperCase());
  const alarms: BoardPageAlarm[] = [];

  const seatChangeDay =
    input.seatChangeDay !== undefined && input.seatChangeDay !== null
      ? IsoDateSchema.parse(input.seatChangeDay.slice(0, 10))
      : null;
  const lastCheckedOn =
    input.lastCheckedOn !== undefined && input.lastCheckedOn !== null
      ? IsoDateSchema.parse(input.lastCheckedOn.slice(0, 10))
      : null;

  const hashUnchanged =
    input.contentUnchanged === true ||
    (input.priorContentSha256 !== undefined &&
      input.priorContentSha256 !== null &&
      input.currentContentSha256 !== undefined &&
      input.currentContentSha256 !== null &&
      input.priorContentSha256 === input.currentContentSha256);

  if (
    seatChangeDay !== null &&
    hashUnchanged &&
    today >= addCalendarDays(seatChangeDay, STALE_AFTER_SEAT_CHANGE_DAYS)
  ) {
    alarms.push(
      BoardPageAlarmSchema.parse({
        alarmId: `bpa:${state}:${input.unitKey}:stale_after_45_days`,
        state,
        unitKey: input.unitKey,
        officeTypeId: input.officeTypeId,
        kind: 'stale_after_45_days',
        detectedOn: today,
        seatChangeDay,
        lastCheckedOn,
      }),
    );
  }

  if (input.nameDiff !== undefined && input.nameDiff !== null) {
    const oldCount = input.nameDiff.oldNames.length;
    const removedCount = input.nameDiff.removedNames.length;
    const newCount = input.nameDiff.newNames.length;
    const triggered =
      input.nameDiff.halfNamesGone === true ||
      input.nameDiff.alarm === 'half_names_gone' ||
      (oldCount >= 2 && removedCount / oldCount >= 0.5 && newCount < oldCount);
    if (triggered) {
      alarms.push(
        BoardPageAlarmSchema.parse({
          alarmId: `bpa:${state}:${input.unitKey}:half_names_gone`,
          state,
          unitKey: input.unitKey,
          officeTypeId: input.officeTypeId,
          kind: 'half_names_gone',
          detectedOn: today,
          lastCheckedOn,
          oldNameCount: oldCount,
          newNameCount: newCount,
          removedNameCount: removedCount,
        }),
      );
    }
  }

  if (
    input.refusalReason !== undefined &&
    input.refusalReason !== null &&
    input.refusalReason.trim() !== ''
  ) {
    const sanitizedReason = input.refusalReason.trim().replace(/[^a-zA-Z0-9._:/-]+/gu, '_');
    alarms.push(
      BoardPageAlarmSchema.parse({
        alarmId: `bpa:${state}:${input.unitKey}:host_refused`,
        state,
        unitKey: input.unitKey,
        officeTypeId: input.officeTypeId,
        kind: 'host_refused',
        detectedOn: today,
        lastCheckedOn,
        refusalReason: sanitizedReason.slice(0, 120),
      }),
    );
  }

  return alarms;
}
