// Whether a cron fires in every period of a given length, and whether two sets of crons fire at the
// same times (PIPE-freshness). Reading a cron and finding its times is the shared package's.
import {
  CronFieldError as CronError,
  cronFireTimes,
  cronFiresOnDay,
  parseCron as readCron,
} from '@citizenrun/shared';
import type { Cron } from '@citizenrun/shared';

export { CronError };
export type { Cron };

/** Reads a cron as the workflows here write it: in numbers, without the names GitHub also takes. */
export function parseCron(text: string): Cron {
  if (/[a-z]/i.test(text)) {
    throw new CronError('a cron is written in numbers here');
  }
  return readCron(text);
}

export type CronPeriod = 'hour' | 'day' | 'week' | 'month' | 'year';

const DAY_MS = 24 * 60 * 60 * 1000;
/** 2024 and 2025, from a Monday: every weekday falls on every day of every month in them. */
const SAMPLE_START = Date.UTC(2024, 0, 1);
const SAMPLE_DAYS = 366 + 365;

/** The days the cron fires on, over the sample, as day numbers from the sample's start. */
function firingDays(cron: Cron): number[] {
  const days: number[] = [];
  for (let day = 0; day < SAMPLE_DAYS; day += 1) {
    if (cronFiresOnDay(cron, new Date(SAMPLE_START + day * DAY_MS))) {
      days.push(day);
    }
  }
  return days;
}

/**
 * True when the cron fires at least once in every period of that length: every hour (a minute in
 * every hour of every day), every day, every week (Monday to Sunday), every calendar month or
 * every calendar year.
 */
export function firesEvery(cron: Cron, period: CronPeriod): boolean {
  if (cron.minutes.size === 0 || cron.hours.size === 0) {
    return false;
  }
  const days = firingDays(cron);
  const everyDay = days.length === SAMPLE_DAYS;
  switch (period) {
    case 'hour':
      return everyDay && cron.hours.size === 24;
    case 'day':
      return everyDay;
    case 'week': {
      for (let week = 0; week + 7 <= SAMPLE_DAYS; week += 7) {
        if (!days.some((day) => day >= week && day < week + 7)) {
          return false;
        }
      }
      return true;
    }
    case 'month':
      return distinct(days, (at) => at.getUTCFullYear() * 12 + at.getUTCMonth()) === 24;
    case 'year':
      return distinct(days, (at) => at.getUTCFullYear()) === 2;
  }
}

/** How many distinct calendar months or years the firing days fall in. */
function distinct(days: readonly number[], key: (at: Date) => number): number {
  return new Set(days.map((day) => key(new Date(SAMPLE_START + day * DAY_MS)))).size;
}

/**
 * Canonical two-year UTC span covering a leap year (including Feb 29), US spring and fall DST
 * transition windows, and a year-end rollover (Dec 31 -> Jan 1).
 */
export const CALENDAR_SLOT_SAMPLE_RANGE: { readonly start: Date; readonly end: Date } =
  Object.freeze({
    start: new Date(Date.UTC(2024, 0, 1, 0, 0, 0)),
    end: new Date(Date.UTC(2026, 0, 1, 0, 0, 0)),
  });

/**
 * Expands one or more five-field UTC cron expressions into every firing instant (epoch ms) within
 * `[range.start, range.end)`, reporting sorted unique slots and any duplicate collisions across
 * multiple expressions.
 */
export function expandCronSlots(
  crons: readonly string[],
  range: { readonly start: Date; readonly end: Date } = CALENDAR_SLOT_SAMPLE_RANGE,
): { readonly slots: readonly number[]; readonly duplicateSlots: readonly number[] } {
  const seen = new Set<number>();
  const duplicates = new Set<number>();
  // The span holds its start and not its end; the times come after the one and up to the other.
  const after = new Date(range.start.getTime() - 1);
  const until = new Date(range.end.getTime() - 1);
  for (const cron of crons) {
    for (const time of cronFireTimes(cron, after, until)) {
      (seen.has(time.getTime()) ? duplicates : seen).add(time.getTime());
    }
  }
  return {
    slots: [...seen].sort((a, b) => a - b),
    duplicateSlots: [...duplicates].sort((a, b) => a - b),
  };
}

export type EffectiveSlotComparison = {
  readonly equivalent: boolean;
  readonly expectedCount: number;
  readonly actualCount: number;
  readonly missingSlots: readonly string[];
  readonly extraSlots: readonly string[];
  readonly duplicateActualSlots: readonly string[];
};

/**
 * Compares the effective UTC firing slots of `expectedCrons` against `actualCrons` across `range`
 * (by default a full leap year + non-leap year span covering Feb 29, DST transitions, and
 * year-end). Recognizes semantically equivalent split crons while flagging any missing, extra, or
 * duplicate slots.
 */
export function compareEffectiveCronSlots(
  expectedCrons: readonly string[],
  actualCrons: readonly string[],
  range: { readonly start: Date; readonly end: Date } = CALENDAR_SLOT_SAMPLE_RANGE,
): EffectiveSlotComparison {
  const expected = expandCronSlots(expectedCrons, range);
  const actual = expandCronSlots(actualCrons, range);
  const expectedSet = new Set(expected.slots);
  const actualSet = new Set(actual.slots);

  const missingSlots: string[] = [];
  for (const slot of expected.slots) {
    if (!actualSet.has(slot)) missingSlots.push(new Date(slot).toISOString());
  }
  const extraSlots: string[] = [];
  for (const slot of actual.slots) {
    if (!expectedSet.has(slot)) extraSlots.push(new Date(slot).toISOString());
  }
  const duplicateActualSlots = actual.duplicateSlots.map((slot) => new Date(slot).toISOString());

  return {
    equivalent:
      missingSlots.length === 0 && extraSlots.length === 0 && duplicateActualSlots.length === 0,
    expectedCount: expected.slots.length,
    actualCount: actual.slots.length,
    missingSlots,
    extraSlots,
    duplicateActualSlots,
  };
}

/**
 * True when the union of `crons` fires at least once in every `period` across the two-year sample.
 */
export function combinedCronsFireEvery(crons: readonly string[], period: CronPeriod): boolean {
  if (crons.length === 0) return false;
  const parsed = crons.map((text) => parseCron(text));
  if (parsed.some((cron) => cron.minutes.size === 0 || cron.hours.size === 0)) {
    return false;
  }
  const dayHours = new Map<number, Set<number>>();
  for (let day = 0; day < SAMPLE_DAYS; day += 1) {
    const at = new Date(SAMPLE_START + day * DAY_MS);
    for (const cron of parsed) {
      if (!cronFiresOnDay(cron, at)) continue;
      const hours = dayHours.get(day) ?? new Set<number>();
      for (const h of cron.hours) hours.add(h);
      dayHours.set(day, hours);
    }
  }
  const days = [...dayHours.keys()].sort((a, b) => a - b);
  const everyDay = days.length === SAMPLE_DAYS;
  switch (period) {
    case 'hour':
      return everyDay && days.every((day) => (dayHours.get(day)?.size ?? 0) === 24);
    case 'day':
      return everyDay;
    case 'week': {
      for (let week = 0; week + 7 <= SAMPLE_DAYS; week += 7) {
        if (!days.some((day) => day >= week && day < week + 7)) {
          return false;
        }
      }
      return true;
    }
    case 'month':
      return distinct(days, (at) => at.getUTCFullYear() * 12 + at.getUTCMonth()) === 24;
    case 'year':
      return distinct(days, (at) => at.getUTCFullYear()) === 2;
  }
}
