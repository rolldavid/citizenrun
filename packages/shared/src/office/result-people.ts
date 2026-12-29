import type { ResultView } from '../schemas/civic.ts';
import { roundDiv } from '../num/rounding.ts';
import { sentOrNull } from '../text/sent-or-null.ts';

/** Lines of a count, by a word no person's name holds. */
const COUNT_LINE =
  /\b(?:write ?ins?|scatter(?:ing|ed)?|(?:under|over) ?votes?|votes?|ballots?|totals?|candidates?|unopposed|vacan(?:t|cy)|none of|no one)\b/u;
/** The same where the whole name is the word: Blank, No and Other are surnames too. */
const COUNT_WORD =
  /^(?:yes|no|for|against|blanks?|(?:all )?others?|misc(?:ellaneous)?|none|n ?a|voids?|spoiled|not assigned|nobody|unknown|tbd)$/u;
/** A line that repeats the sum of the others. */
const TOTAL_LINE = /\btotals?\b/u;

const wordsOf = (name: string): string =>
  name
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

/** Whether a name of a result is a line of its count, as "Write-ins" and "Contest totals" are, and no person's. */
export function isCountLine(name: string): boolean {
  const words = wordsOf(name);
  return words === '' || COUNT_LINE.test(words) || COUNT_WORD.test(words);
}

export type ResultPerson = {
  name: string;
  party: string | null;
  /** Null where nobody's votes are on file. */
  votes: number | null;
  winner: boolean;
  /** Of every vote counted, in basis points; null unless the votes of all are known. */
  shareBp: number | null;
};

export type ResultPeople = {
  /** Everyone the result names, by votes. */
  people: ResultPerson[];
  /** The votes of the lines that name nobody; null for none. */
  otherVotes: { votes: number; shareBp: number | null } | null;
  /** Why there are no shares: the list is short of the total or over it, there is no total, or no votes. */
  gap: 'none' | 'short' | 'over' | 'no_total' | 'no_votes';
  /** How many votes the list is short of the total; null for any other gap. */
  missingVotes: number | null;
};

/**
 * Whether the votes bear out that nobody else ran in a race the row calls uncontested. Votes beyond those
 * of the listed names went to somebody, so there it can only be said that no other candidate is listed.
 */
export function nobodyElseRan(result: RaceFacts): boolean {
  if (result.contested !== false) {
    return false;
  }
  const { gap, otherVotes } = resultPeople(result);
  const total = result.totalVotes ?? 0;
  if (result.candidates === null && total > 0) {
    return result.winnerVotes === total;
  }
  return otherVotes === null && (total === 0 || gap === 'none');
}

/**
 * From this share of the votes on, in basis points, given to names that are not listed, it is not known
 * whether a race on file as uncontested had an opponent (D-1173). A smaller share is ordinary write-ins.
 */
export const UNLISTED_VOTES_IN_DOUBT_BP = 1_000;

type RaceFacts = Pick<ResultView, 'candidates' | 'contested' | 'totalVotes' | 'winnerVotes'>;

/**
 * `contested` as the scores read it: null as well where the race is on file as uncontested and too many
 * votes went to names not listed. No words come from it: those are soleRunOf's.
 */
export function scoredContested(result: RaceFacts): boolean | null {
  const { contested, totalVotes, winnerVotes } = result;
  if (contested !== false || totalVotes === null || totalVotes === 0) {
    return contested;
  }
  const named = resultPeople(result).people.reduce(
    (votes, person) => votes + (person.votes ?? 0),
    0,
  );
  // Without the names, the votes of the winner.
  const listed = Math.max(named, winnerVotes ?? 0);
  return (totalVotes - listed) * 10_000 >= totalVotes * UNLISTED_VOTES_IN_DOUBT_BP ? null : false;
}

/** What can be said of a race with one listed side: that nobody else ran, or only that nobody else is listed. */
export type SoleRun = 'nobody_else' | 'none_listed';

/**
 * The one reader of `contested` for words (D-1173): null where somebody else ran or that is not known.
 * An answer without the names carries the verdict itself, and one from before it did bears nothing out.
 */
export function soleRunOf(
  result: RaceFacts | (Pick<ResultView, 'contested'> & { nobodyElseRan: boolean }),
): SoleRun | null {
  if (result.contested !== false) {
    return null;
  }
  const alone =
    'candidates' in result ? nobodyElseRan(result) : sentOrNull(result.nobodyElseRan) === true;
  return alone ? 'nobody_else' : 'none_listed';
}

/** How many of the newest election days Ease looks for an opponent on (L-ease-inputs). */
const EASE_DAYS = 2;

/**
 * Whether "nobody else ran" can be said of the last elections Ease counted as uncontested. Which kind of
 * vote it counted is not sent, so it takes the newest days of each kind and party: every race of them on
 * file as uncontested bears it out, and there is one.
 */
export function lastRacesBearOut(
  results: readonly (RaceFacts & Pick<ResultView, 'electionDate' | 'kind' | 'party'>)[],
): boolean {
  const days = new Map<string, Set<string>>();
  const keyOf = ({ kind, party }: Pick<ResultView, 'kind' | 'party'>): string =>
    `${kind} ${party ?? ''}`;
  for (const result of results) {
    days.set(keyOf(result), (days.get(keyOf(result)) ?? new Set()).add(result.electionDate));
  }
  const said = results
    .filter((result) =>
      [...(days.get(keyOf(result)) ?? [])].sort().slice(-EASE_DAYS).includes(result.electionDate),
    )
    .map(soleRunOf)
    .filter((sole) => sole !== null);
  return said.length > 0 && said.every((sole) => sole === 'nobody_else');
}

/** Everyone who ran in a past election by votes, with shares only where the list holds every vote. */
export function resultPeople(result: Pick<ResultView, 'candidates' | 'totalVotes'>): ResultPeople {
  const { totalVotes } = result;
  const lines = (result.candidates ?? []).filter(({ name }) => !TOTAL_LINE.test(wordsOf(name)));
  const sum = lines.reduce((votes, line) => votes + line.votes, 0);
  // A total of 0 is never a count: zeros on every line stand for votes that nobody gave.
  const uncounted = sum === 0 && lines.length > 0;
  const gap = uncounted
    ? 'no_votes'
    : totalVotes === null
      ? 'no_total'
      : sum === totalVotes
        ? 'none'
        : sum < totalVotes
          ? 'short'
          : 'over';
  const shareBp = (votes: number): number | null =>
    gap === 'none' && sum > 0 ? roundDiv(votes * 10_000, sum) : null;
  const other = lines.filter(({ name }) => isCountLine(name));
  const otherVotes = other.reduce((votes, line) => votes + line.votes, 0);
  return {
    people: lines
      .filter(({ name }) => !isCountLine(name))
      .map(({ name, party, votes, winner }) => ({
        name,
        party,
        votes: uncounted ? null : votes,
        winner,
        shareBp: shareBp(votes),
      }))
      // The sort is stable: of two with the same votes, the one who won first, then as sent.
      .sort((a, b) => (b.votes ?? 0) - (a.votes ?? 0) || Number(b.winner) - Number(a.winner)),
    otherVotes: otherVotes === 0 ? null : { votes: otherVotes, shareBp: shareBp(otherVotes) },
    gap,
    missingVotes: gap === 'short' && totalVotes !== null ? totalVotes - sum : null,
  };
}
