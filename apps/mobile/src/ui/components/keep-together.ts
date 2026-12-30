const NO_BREAK = '\u00a0';

/**
 * A row's line with the breaks taken out that would leave one short word by itself: a state's code
 * stays on the line of its place ("Madison, WI"), and the last word on the line of the one before it
 * ("a year"). The words are the same; only where a line may break changes, so it is used where a line
 * is drawn and not in the name a screen reader reads.
 */
export function keepTogether(line: string): string {
  return line
    .replace(/, (?=[A-Z]{2}(?:\s|$))/gu, `,${NO_BREAK}`)
    .replace(/ (?=[^\s\u00a0]{1,8}$)/u, NO_BREAK);
}

export { keepDates } from '@citizenrun/shared/pages/keep-dates';
