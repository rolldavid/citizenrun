const NO_BREAK = '\u00a0';

/** A short month and its day: "Dec 9". */
const MONTH_THEN_DAY = /(?<=(?:^|[^\p{L}])\p{Lu}\p{L}{2,3}\.?) (?=\d{1,2}(?!\d))/gu;

/**
 * A line with each short date kept whole: a narrow tile would leave the day alone on the next line.
 * As above, only for a line as it is drawn.
 */
export function keepDates(line: string): string {
  return line.replaceAll(MONTH_THEN_DAY, NO_BREAK);
}
