// The fire times of a five-field cron, as GitHub Actions reads it: `*`, numbers, names of months and
// weekdays, lists, ranges and steps; a restricted day of month and a restricted day of week match
// either one; 7 is Sunday. UTC, unless the schedule names a time zone. Pure: every instant is an
// argument.

type Field = {
  readonly name: string;
  readonly min: number;
  readonly max: number;
  /** The three-letter names the field takes, the first of them standing for `min`. */
  readonly words?: readonly string[];
};

const MONTHS = 'JAN FEB MAR APR MAY JUN JUL AUG SEP OCT NOV DEC'.split(' ');
const WEEKDAYS = 'SUN MON TUE WED THU FRI SAT'.split(' ');

const FIELDS: readonly Field[] = [
  { name: 'minute', min: 0, max: 59 },
  { name: 'hour', min: 0, max: 23 },
  { name: 'day of month', min: 1, max: 31 },
  { name: 'month', min: 1, max: 12, words: MONTHS },
  { name: 'day of week', min: 0, max: 7, words: WEEKDAYS },
];

const NUMBER = /^\d{1,2}$/;
const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;
/** A cron that does not fire within this many days of `after` has no next fire. */
const HORIZON_DAYS = 400;

/** A cron string that is not five valid fields, or a time zone nobody knows. */
export class CronFieldError extends Error {
  override readonly name = 'CronFieldError';
}

function parseNumber(text: string, field: Field, max: number): number {
  const word = field.words?.indexOf(text.toUpperCase()) ?? -1;
  if (word >= 0) {
    return field.min + word;
  }
  if (!NUMBER.test(text)) {
    throw new CronFieldError(`the ${field.name} field holds a value that is not a number`);
  }
  const value = Number(text);
  if (value < field.min || value > max) {
    throw new CronFieldError(`the ${field.name} field holds a value out of range`);
  }
  return value;
}

function parseField(text: string, field: Field): { values: Set<number>; any: boolean } {
  const values = new Set<number>();
  let any = false;
  for (const part of text.split(',')) {
    const [range, stepText, extra] = part.split('/');
    if (range === undefined || range === '' || extra !== undefined) {
      throw new CronFieldError(`the ${field.name} field holds an unreadable part`);
    }
    const step = stepText === undefined ? 1 : parseNumber(stepText, field, field.max);
    if (step < 1) {
      throw new CronFieldError(`the ${field.name} field holds a step of 0`);
    }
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
        throw new CronFieldError(`the ${field.name} field holds an unreadable range`);
      }
      from = parseNumber(low, field, field.max);
      to =
        high === undefined
          ? stepText === undefined
            ? from
            : field.max
          : parseNumber(high, field, field.max);
      if (to < from) {
        throw new CronFieldError(`the ${field.name} field holds a range that runs backwards`);
      }
    }
    for (let value = from; value <= to; value += step) {
      values.add(value);
    }
  }
  return { values, any };
}

/** The fields of a cron, each as the values it takes, in order. */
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

const ordered = (values: Iterable<number>): Set<number> =>
  new Set([...values].sort((a, b) => a - b));

/** Reads a five-field cron; anything else throws CronFieldError. */
export function parseCron(text: string): Cron {
  const parts = text.trim().split(/\s+/);
  if (parts.length !== FIELDS.length) {
    throw new CronFieldError('a cron has five fields');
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
    throw new CronFieldError('a cron has five fields');
  }
  const weekdays = new Set([...dayOfWeek.values].map((day) => (day === 7 ? 0 : day)));
  return {
    minutes: ordered(minute.values),
    hours: ordered(hour.values),
    daysOfMonth: dayOfMonth.values,
    months: month.values,
    daysOfWeek: weekdays,
    anyDayOfMonth: dayOfMonth.any,
    anyDayOfWeek: dayOfWeek.any || weekdays.size === 7,
  };
}

/**
 * Whether the cron fires on a date, given as its midnight in UTC: a restricted day of month and a
 * restricted day of week match either one.
 */
export function cronFiresOnDay(cron: Cron, day: Date): boolean {
  if (!cron.months.has(day.getUTCMonth() + 1)) {
    return false;
  }
  const byMonthDay = cron.daysOfMonth.has(day.getUTCDate());
  const byWeekDay = cron.daysOfWeek.has(day.getUTCDay());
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

/** How far a zone's clock is ahead of UTC at an instant, in milliseconds. */
type OffsetAt = (utcMs: number) => number;

const offsets = new Map<string, OffsetAt>();

function offsetsOf(timezone: string): OffsetAt {
  const known = offsets.get(timezone);
  if (known !== undefined) {
    return known;
  }
  let format: Intl.DateTimeFormat;
  try {
    format = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    });
  } catch {
    throw new CronFieldError('the time zone is not known');
  }
  const offsetAt: OffsetAt = (utcMs) => {
    const part: Record<string, number> = {};
    for (const { type, value } of format.formatToParts(utcMs)) {
      part[type] = Number(value);
    }
    const local = Date.UTC(
      part.year ?? 0,
      (part.month ?? 1) - 1,
      part.day,
      part.hour,
      part.minute,
      part.second,
    );
    return local - Math.floor(utcMs / 1000) * 1000;
  };
  offsets.set(timezone, offsetAt);
  return offsetAt;
}

/**
 * The instants of the given clock times of one local day, in order, each once. A time the clocks skip
 * moves to the instant they jump; one that comes twice counts the first time.
 */
function localTimes(day: number, clockTimes: readonly number[], offsetAt: OffsetAt): number[] {
  const early = offsetAt(day - DAY_MS / 2 - offsetAt(day));
  const late = offsetAt(day + DAY_MS * 1.5 - offsetAt(day));
  if (early === late) {
    return clockTimes.map((time) => day + time - early);
  }
  const instants = new Set<number>();
  for (const time of clockTimes) {
    const before = day + time - early;
    const after = day + time - late;
    if (offsetAt(before) === early) {
      instants.add(before);
    } else if (offsetAt(after) === late) {
      instants.add(after);
    } else {
      // Between the two lies the jump: the first instant with the later offset.
      let low = Math.min(before, after);
      let high = Math.max(before, after);
      while (high - low > MINUTE_MS) {
        const middle = low + Math.floor((high - low) / 2 / MINUTE_MS) * MINUTE_MS;
        if (offsetAt(middle) === late) {
          high = middle;
        } else {
          low = middle;
        }
      }
      instants.add(offsetAt(low) === late ? low : high);
    }
  }
  return [...instants].sort((a, b) => a - b);
}

/** The fire times of one calendar day, in order; `day` is that date's midnight written as UTC. */
type DayFires = (day: number) => readonly number[];

function dayFires(cron: string, timezone: string | null): DayFires {
  const parsed = parseCron(cron);
  const clockTimes = [...parsed.hours].flatMap((hour) =>
    [...parsed.minutes].map((minute) => (hour * 60 + minute) * MINUTE_MS),
  );
  const offsetAt = timezone === null ? null : offsetsOf(timezone);
  return (day) => {
    if (!cronFiresOnDay(parsed, new Date(day))) {
      return [];
    }
    return offsetAt === null
      ? clockTimes.map((time) => day + time)
      : localTimes(day, clockTimes, offsetAt);
  };
}

const utcDayOf = (ms: number): number => Math.floor(ms / DAY_MS) * DAY_MS;

/**
 * The first time the cron fires strictly after `after`, to the minute; null when it does not fire
 * within 400 days. Throws CronFieldError for a cron that is not five valid fields.
 */
export function nextCronFire(
  cron: string,
  after: Date,
  timezone: string | null = null,
): Date | null {
  const fires = dayFires(cron, timezone);
  const start = Math.floor(after.getTime() / MINUTE_MS) * MINUTE_MS + MINUTE_MS;
  const limit = after.getTime() + HORIZON_DAYS * DAY_MS;
  // A zone's date is at most one day away from the date in UTC.
  const margin = timezone === null ? 0 : DAY_MS;
  for (let day = utcDayOf(start) - margin; day <= limit + margin; day += DAY_MS) {
    const at = fires(day).find((time) => time >= start);
    if (at !== undefined) {
      return at <= limit ? new Date(at) : null;
    }
  }
  return null;
}

/** 29 February comes back after eight years at the latest. */
const LOOKBACK_DAYS = 8 * 366;

/** The last time the cron fired at or before `at`; null when it did not within eight years. */
export function lastCronFire(cron: string, at: Date, timezone: string | null = null): Date | null {
  const fires = dayFires(cron, timezone);
  const end = at.getTime();
  const margin = timezone === null ? 0 : DAY_MS;
  for (
    let day = utcDayOf(end) + margin;
    day >= end - LOOKBACK_DAYS * DAY_MS - margin;
    day -= DAY_MS
  ) {
    const last = fires(day).findLast((time) => time <= end);
    if (last !== undefined) {
      return new Date(last);
    }
  }
  return null;
}

/** The times the cron fires strictly after `after` and up to `until`, in order. */
export function* cronFireTimes(
  cron: string,
  after: Date,
  until: Date,
  timezone: string | null = null,
): Generator<Date, void> {
  const fires = dayFires(cron, timezone);
  const margin = timezone === null ? 0 : DAY_MS;
  for (
    let day = utcDayOf(after.getTime()) - margin;
    day <= until.getTime() + margin;
    day += DAY_MS
  ) {
    for (const time of fires(day)) {
      if (time > after.getTime() && time <= until.getTime()) {
        yield new Date(time);
      }
    }
  }
}

/** How often a cron fired in a span, and the first and the last time. */
export type CronFires = {
  readonly count: number;
  readonly first: Date | null;
  readonly last: Date | null;
};

/** The fires strictly after `after` and up to `until`, whatever the length of the span. */
export function cronFiresBetween(
  cron: string,
  after: Date,
  until: Date,
  timezone: string | null = null,
): CronFires {
  let count = 0;
  let first: Date | null = null;
  let last: Date | null = null;
  for (const time of cronFireTimes(cron, after, until, timezone)) {
    count += 1;
    first ??= time;
    last = time;
  }
  return { count, first, last };
}
