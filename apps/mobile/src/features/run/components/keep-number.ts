/** A space before a word with a digit in it: "District 2", "Seat 4B". */
const BEFORE_NUMBER = / (?=[^ ]*\d)/g;
const NO_BREAK = '\u00a0';

/** An office's title whose numbers stay on the line of the word before them. */
export function keepNumber(title: string): string {
  return title.replace(BEFORE_NUMBER, NO_BREAK);
}
