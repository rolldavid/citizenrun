// The one place PM-calendar builds a date (D-252). A 'YYYY-MM-DD' string is split into its parts and never
// handed to the Date constructor, which would read it as UTC midnight and shift the day west of Greenwich.

export type LocalDay = { year: number; month: number; day: number }; // month 1 to 12

const DAY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Years below 1000 are refused: the Date constructor and Date.UTC read years 0 to 99 as 1900 to 1999. */
const FIRST_YEAR = 1000;

function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

function daysInMonth(year: number, month: number): number {
  if (month === 2) {
    return isLeapYear(year) ? 29 : 28;
  }
  return month === 4 || month === 6 || month === 9 || month === 11 ? 30 : 31;
}

/** Parses 'YYYY-MM-DD' into its parts, or null when it is not a real calendar date. Never builds a Date from the string. */
export function parseLocalDay(value: string): LocalDay | null {
  const match = DAY_PATTERN.exec(value);
  if (match === null) {
    return null;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < FIRST_YEAR || month < 1 || month > 12 || day < 1) {
    return null;
  }
  if (day > daysInMonth(year, month)) {
    return null;
  }
  return { year, month, day };
}

/** iOS all-day event: start and end at local midnight of the day (Apple's all-day events float). */
export function iosEventDates(day: LocalDay): { startDate: Date; endDate: Date } {
  const midnight = new Date(day.year, day.month - 1, day.day);
  return { startDate: midnight, endDate: midnight };
}

/** Android all-day event: UTC midnight of the day to UTC midnight of the next day. */
export function androidEventDates(day: LocalDay): { startDate: Date; endDate: Date } {
  // Date.UTC carries day 32 into the next month and December 32 into January.
  return {
    startDate: new Date(Date.UTC(day.year, day.month - 1, day.day)),
    endDate: new Date(Date.UTC(day.year, day.month - 1, day.day + 1)),
  };
}
