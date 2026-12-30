// Five-field cron strings as GitHub Actions reads them (UTC), and whether one fires in every
// period of a given length (PIPE-freshness).

export type Cron = {
  readonly minutes: ReadonlySet<number>;
  readonly hours: ReadonlySet<number>;
  readonly daysOfMonth: ReadonlySet<number>;
  readonly months: ReadonlySet<number>;
  /** 0 is Sunday; 7 is read as 0. */
  readonly daysOfWeek: ReadonlySet<number>;
  /** The day-of-month field is `*` (or a full step of it). */
  readonly anyDayOfMonth: boolean;
  /** The day-of-week field is `*` (or a full step of it). */
  readonly anyDayOfWeek: boolean;
};

export type CronPeriod = 'hour' | 'day' | 'week' | 'month' | 'year';

export class CronError extends Error {
  override readonly name = 'CronError';
}

const FIELDS = [
  { name: 'minute', min: 0, max: 59 },
  { name: 'hour', min: 0, max: 23 },
  { name: 'day of month', min: 1, max: 31 },
  { name: 'month', min: 1, max: 12 },
  { name: 'day of week', min: 0, max: 7 },
] as const;

const NUMBER = /^\d{1,2}$/;

function parseNumber(text: string, min: number, max: number, what: string): number {
  if (!NUMBER.test(text)) {
    throw new CronError(`the ${what} field holds ${JSON.stringify(text)}, not a number`);
  }
  const value = Number(text);
  if (value < min || value > max) {
    throw new CronError(
      `the ${what} field holds ${String(value)}, outside ${String(min)}-${String(max)}`,
    );
  }
  return value;
}

/** One field's values, and whether it is unrestricted (`*`, or `*` with a step of 1). */
function parseField(
  text: string,
  field: (typeof FIELDS)[number],
): { values: Set<number>; any: boolean } {
  const values = new Set<number>();
  let any = false;
  for (const part of text.split(',')) {
    const [range, stepText, extra] = part.split('/');
    if (range === undefined || range === '' || extra !== undefined) {
      throw new CronError(`the ${field.name} field holds ${JSON.stringify(part)}`);
    }
    const step = stepText === undefined ? 1 : parseNumber(stepText, 1, field.max, field.name);
    let from: number;
    let to: number;
    if (range === '*') {
      from = field.min;
      to = field.max;
      if (step === 1) {
        any = true;
      }
    } else {
      const [low, high, more] = range.split('-');
      if (low === undefined || more !== undefined) {
        throw new CronError(`the ${field.name} field holds ${JSON.stringify(part)}`);
      }
      from = parseNumber(low, field.min, field.max, field.name);
      to =
        high === undefined
          ? stepText === undefined
            ? from
            : field.max
          : parseNumber(high, field.min, field.max, field.name);
      if (to < from) {
        throw new CronError(`the ${field.name} field holds a range that runs backwards`);
      }
    }
    for (let value = from; value <= to; value += step) {
      values.add(value);
    }
  }
  return { values, any };
}

/** Reads a five-field cron: `*`, numbers, lists, ranges and steps; anything else throws CronError. */
export function parseCron(text: string): Cron {
  const parts = text.trim().split(/\s+/);
  if (parts.length !== FIELDS.length) {
    throw new CronError(`a cron has five fields, not ${String(parts.length)}`);
  }
  const [minute, hour, dayOfMonth, month, dayOfWeek] = FIELDS.map((field, i) =>
    parseField(parts[i] ?? '', field),
  );
  if (
    minute === undefined ||
    hour === undefined ||
    dayOfMonth === undefined ||
    month === undefined ||
    dayOfWeek === undefined
  ) {
    throw new CronError('a cron has five fields');
  }
  const weekdays = new Set([...dayOfWeek.values].map((day) => (day === 7 ? 0 : day)));
  return {
    minutes: minute.values,
    hours: hour.values,
    daysOfMonth: dayOfMonth.values,
    months: month.values,
    daysOfWeek: weekdays,
    anyDayOfMonth: dayOfMonth.any,
    anyDayOfWeek: dayOfWeek.any || weekdays.size === 7,
  };
}

const DAY_MS = 24 * 60 * 60 * 1000;
/** 2024 and 2025, from a Monday: every weekday falls on every day of every month in them. */
const SAMPLE_START = Date.UTC(2024, 0, 1);
const SAMPLE_DAYS = 366 + 365;

/** Whether the cron fires on a UTC day: cron's rule that a restricted day of month or of week matches. */
function firesOnDay(cron: Cron, at: Date): boolean {
  if (!cron.months.has(at.getUTCMonth() + 1)) {
    return false;
  }
  const byMonthDay = cron.daysOfMonth.has(at.getUTCDate());
  const byWeekDay = cron.daysOfWeek.has(at.getUTCDay());
  if (cron.anyDayOfMonth && cron.anyDayOfWeek) {
    return true;
  }
  if (cron.anyDayOfMonth) {
    return byWeekDay;
  }
  if (cron.anyDayOfWeek) {
    return byMonthDay;
  }
  return byMonthDay || byWeekDay;
}

/** The days the cron fires on, over the sample, as day numbers from the sample's start. */
function firingDays(cron: Cron): number[] {
  const days: number[] = [];
  for (let day = 0; day < SAMPLE_DAYS; day += 1) {
    if (firesOnDay(cron, new Date(SAMPLE_START + day * DAY_MS))) {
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

const HOUR_MS = 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;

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
  const startMs = range.start.getTime();
  const endMs = range.end.getTime();
  if (endMs <= startMs || crons.length === 0) {
    return { slots: [], duplicateSlots: [] };
  }
  const parsed = crons.map((text) => parseCron(text));
  const seen = new Set<number>();
  const duplicates = new Set<number>();

  const firstDayUtc = Date.UTC(
    range.start.getUTCFullYear(),
    range.start.getUTCMonth(),
    range.start.getUTCDate(),
  );
  for (let dayMs = firstDayUtc; dayMs < endMs; dayMs += DAY_MS) {
    const dayDate = new Date(dayMs);
    for (const cron of parsed) {
      if (!firesOnDay(cron, dayDate)) continue;
      for (const hour of cron.hours) {
        const hourMs = dayMs + hour * HOUR_MS;
        for (const minute of cron.minutes) {
          const slotMs = hourMs + minute * MINUTE_MS;
          if (slotMs < startMs || slotMs >= endMs) continue;
          if (seen.has(slotMs)) {
            duplicates.add(slotMs);
          } else {
            seen.add(slotMs);
          }
        }
      }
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
      if (!firesOnDay(cron, at)) continue;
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
