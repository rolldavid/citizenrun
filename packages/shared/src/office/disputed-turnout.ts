// The turnout where two official counts of the voters differ: a share of either would look exact.
import type { TFunction } from '../i18n/format/t-function.ts';
import { roundDiv } from '../num/rounding.ts';

const WHOLE_BP = 10_000;
const PERCENT_BP = 100;
/** Ends this far apart are both said. */
const APART_BP = 200; // L-office-turnout

/** A share in basis points, as the whole percent nearest to it, in basis points. */
export const wholePercentBp = (rateBp: number): number => roundDiv(rateBp, PERCENT_BP) * PERCENT_BP;

/** The ballots as a share of a count of voters, in basis points; never more than all of them. */
const shareOf = (ballots: number, voters: number): number =>
  Math.min(WHOLE_BP, roundDiv(ballots * WHOLE_BP, voters));

/**
 * The turnout in words where two counts of the registered voters differ (D-944), never exact: "about"
 * a whole percent, or both ends where they are two points or more apart. No count may be 0.
 */
export function disputedTurnoutWords(
  ballots: number,
  /** The count the page reads first, then the one that differs. */
  counts: readonly [number, number],
  t: TFunction,
): string {
  const [first, second] = [shareOf(ballots, counts[0]), shareOf(ballots, counts[1])];
  const low = Math.min(first, second);
  const high = Math.max(first, second);
  if (high - low >= APART_BP) {
    return wholePercentBp(low) === 0
      ? t('office:results.turnoutUpTo', { high: wholePercentBp(high) })
      : t('office:results.turnoutBetween', {
          low: wholePercentBp(low),
          high: wholePercentBp(high),
        });
  }
  return wholePercentBp(first) === 0
    ? t('office:results.turnoutUnder', { rateBp: PERCENT_BP })
    : t('office:results.turnoutAbout', { rateBp: wholePercentBp(first) });
}
