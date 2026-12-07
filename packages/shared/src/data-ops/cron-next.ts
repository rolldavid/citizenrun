// The next fire time of a five-field UTC cron, as GitHub Actions reads it: `*`, numbers, lists,
// ranges and steps; a restricted day of month and a restricted day of week match either one; 7 is
// Sunday. It reads a cron the way the pipeline's `parseCron` does. Pure: the instant is an argument.

const FIELDS = [
  { name: 'minute', min: 0, max: 59 },
  { name: 'hour', min: 0, max: 23 },
  { name: 'day of month', min: 1, max: 31 },
  { name: 'month', min: 1, max: 12 },
  { name: 'day of week', min: 0, max: 7 },
] as const;

const NUMBER = /^\d{1,2}$/;
const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;
/** A cron that does not fire within this many days of `after` has no next fire. */
const HORIZON_DAYS = 400;

/** A cron string that is not five valid fields. */
export class CronFieldError extends Error {
  override readonly name = 'CronFieldError';
}

type Field = (typeof FIELDS)[number];

function parseNumber(text: string, field: Field, max: number): number {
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

type ParsedCron = {
  minutes: readonly number[];
  hours: readonly number[];
  daysOfMonth: ReadonlySet<number>;
  months: ReadonlySet<number>;
  daysOfWeek: ReadonlySet<number>;
  anyDayOfMonth: boolean;
  anyDayOfWeek: boolean;
};

function readCron(text: string): ParsedCron {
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
    minutes: [...minute.values].sort((a, b) => a - b),
    hours: [...hour.values].sort((a, b) => a - b),
    daysOfMonth: dayOfMonth.values,
    months: month.values,
    daysOfWeek: weekdays,
    anyDayOfMonth: dayOfMonth.any,
    anyDayOfWeek: dayOfWeek.any || weekdays.size === 7,
  };
}

function firesOnDay(cron: ParsedCron, day: Date): boolean {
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

/**
 * The first time the cron fires strictly after `after`, in UTC to the minute; null when it does
 * not fire within 400 days. Throws CronFieldError for a cron that is not five valid fields.
 */
export function nextCronFire(cron: string, after: Date): Date | null {
  const parsed = readCron(cron);
  const start = Math.floor(after.getTime() / MINUTE_MS) * MINUTE_MS + MINUTE_MS;
  const limit = after.getTime() + HORIZON_DAYS * DAY_MS;
  const firstDay = Math.floor(start / DAY_MS) * DAY_MS;
  for (let day = firstDay; day <= limit; day += DAY_MS) {
    if (!firesOnDay(parsed, new Date(day))) {
      continue;
    }
    for (const hour of parsed.hours) {
      for (const minute of parsed.minutes) {
        const at = day + hour * 60 * MINUTE_MS + minute * MINUTE_MS;
        if (at >= start) {
          return at <= limit ? new Date(at) : null;
        }
      }
    }
  }
  return null;
}
