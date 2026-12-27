import type { BUnnamedSeat } from '../bundle/unnamed-seats.ts';
import type { UnnamedSeatReason } from '../constants/unnamed-seats.ts';
import { lastDayOf } from '../freshness/part-day.ts';
import type { ElectionKind } from '../scoring/turnout-class.ts';
import { namesNoPerson } from './no-person.ts';
import { compareSeats, resultSeatLabel } from './seat-key.ts';

// Why a seat has no name is true on the day of its proof. A newer fact about the seat ends it: somebody
// was elected or sits there now. The API asks at every read, for results arrive without an edition; the
// loader asks the same of what it stages.

/** Somebody who holds or held a seat of the office. */
export type SeatHolderFact = {
  seatLabel: string | null;
  since: string | null;
  /** The day of the list the holder stands on; a list without a day says nothing. */
  listedOn: string | null;
  /** Holds the seat now, as far as the page or the edition lists them. */
  open: boolean;
};

/** A result of the office. */
export type SeatResultFact = {
  electionDate: string;
  takesOfficeOn: string | null;
  kind: ElectionKind;
  /** The seat as a result has it, `ward-2`. */
  seat: string | null;
  /** The names of its winners, as the result has them: one can be a line of write-ins. */
  winners: readonly string[];
  /** It has a winner without a name: the votes of one, or a judge who was kept. */
  isWon: boolean;
};

/** A vote of the office that is on file and not called off. */
export type SeatVoteFact = { electionDate: string; kind: ElectionKind };

export type SeatFacts = {
  /** The office has one seat, so every fact is about it. */
  oneSeat: boolean;
  termYears: number | null;
  today: string;
  holders: readonly SeatHolderFact[];
  results: readonly SeatResultFact[];
  votes: readonly SeatVoteFact[];
};

/** The reasons about one election, which end with the next regular one of the seat. */
const OF_ONE_ELECTION: ReadonlySet<string> = new Set<UnnamedSeatReason>([
  'too_few_filed',
  'elected_not_named',
  'tie',
]);
/** The longest time between the last day to file and the vote: a proof so near before a vote is of that one. */
const FILING_LEAD_DAYS = 200;
/** A winner whose first day is not known takes the seat within so many days of the vote. */
const FIRST_DAY_WITHIN_DAYS = 100;
/** The term of an office that states none, after which its next regular vote has passed. */
const SHORTEST_TERM_YEARS = 2;

type Order = 'before' | 'same_day' | 'after' | 'unordered';

/** How `day` lies to `proof`; either can be a year or a month alone. */
function orderOf(day: string, proof: string): Order {
  const length = Math.min(day.length, proof.length);
  const [a, b] = [day.slice(0, length), proof.slice(0, length)];
  if (a !== b) {
    return a > b ? 'after' : 'before';
  }
  return length === 10 ? 'same_day' : 'unordered';
}

/** A whole day moved by some days or months. */
function moved(day: string, by: { days?: number; months?: number }): string {
  const [year = 0, month = 1, date = 1] = day.split('-').map(Number);
  const at = new Date(Date.UTC(year, month - 1 + (by.months ?? 0), date + (by.days ?? 0)));
  return at.toISOString().slice(0, 10);
}

/** Whether a vote lies so shortly before a day that its winners may have taken their seats after it. */
const isNear = ({ electionDate }: SeatResultFact, day: string): boolean =>
  electionDate <= day && moved(electionDate, { days: FIRST_DAY_WITHIN_DAYS }) >= day;

type Asked = Pick<BUnnamedSeat, 'seat_label' | 'reason' | 'as_of' | 'checked_at'>;

/** Whether nothing newer than its proof is known of the seat an answer speaks of. A doubt ends it. */
export function reasonStands(answer: Asked, facts: SeatFacts): boolean {
  const { seat_label: label, reason } = answer;
  const proof = answer.as_of ?? answer.checked_at.slice(0, 10);
  const seatOf = (other: string | null): 'same' | 'other' | 'unknown' =>
    facts.oneSeat ? 'same' : compareSeats(label, other);
  /** Whether a fact of that day about that seat ends the answer. */
  const ends = (day: string, seat: 'same' | 'other' | 'unknown'): boolean => {
    const order = orderOf(day, proof);
    return (
      seat !== 'other' &&
      (order === 'after' || order === 'unordered' || (order === 'same_day' && seat === 'same'))
    );
  };

  const isOfOneVote = OF_ONE_ELECTION.has(reason);
  const own = isOfOneVote ? voteOf(reason, proof, facts) : (lastDayOf(proof) ?? proof);
  const isPerson = ({ winners }: SeatResultFact): boolean =>
    winners.some((name) => !namesNoPerson(name));

  let newcomers = 0; // since the proof, to a seat nobody knows
  for (const holder of facts.holders) {
    const seat = seatOf(holder.seatLabel);
    const day = holder.since ?? holder.listedOn;
    const isNewer = day !== null && ends(day, seat);
    // Nobody knows which seat a holder without a label took, nor when: a named seat is not said empty.
    const isDoubt = day === null && holder.open && label !== null && seat === 'unknown';
    if ((seat === 'same' && (holder.open || isNewer)) || isDoubt) {
      return false;
    }
    newcomers += isNewer ? 1 : 0;
  }
  // The other seats of a board were won in the vote the answer is about: their winners sit by now.
  const elected =
    isOfOneVote && label === null
      ? new Set(
          facts.results
            .filter((each) => isNear(each, own))
            .flatMap(({ winners }) => winners.filter((name) => !namesNoPerson(name))),
        ).size
      : 0;
  if (newcomers > elected) {
    return false;
  }

  if (reason === 'not_elected' && (facts.votes.length > 0 || facts.results.length > 0)) {
    return false;
  }

  const seatOfResult = (result: SeatResultFact) => seatOf(resultSeatLabel(result.seat));
  const isWon = facts.results.some((result) => {
    const { electionDate, takesOfficeOn: began } = result;
    const seat = seatOfResult(result);
    if (electionDate <= own) {
      // A line of write-ins won the vote the answer is about: that is why nobody is named. And a
      // winner of that vote is of another seat, unless it is certainly this one.
      if (!isPerson(result) || (isOfOneVote && seat !== 'same')) {
        return false;
      }
    } else if (!result.isWon && result.winners.length === 0) {
      return false;
    }
    if (ends(electionDate, seat)) {
      return true;
    }
    return began === null
      ? // Nothing says whether the winner sat before the proof or took the seat after it.
        seat !== 'other' && isNear(result, own)
      : began <= facts.today && ends(began, seat);
  });
  if (isWon) {
    return false;
  }

  if (!isOfOneVote) {
    return true;
  }
  const isOfOthers = (day: string): boolean => {
    const held = facts.results.filter((result) => result.electionDate === day);
    return held.length > 0 && held.every((result) => seatOfResult(result) === 'other');
  };
  const isOver =
    regularDays(facts).some((day) => day > own && day <= facts.today && !isOfOthers(day)) ||
    moved(own, { months: Math.round((facts.termYears ?? SHORTEST_TERM_YEARS) * 12) }) <=
      facts.today;
  return !isOver;
}

/** The days of the office's regular votes on file, the oldest first. */
function regularDays(facts: SeatFacts): string[] {
  const days = [...facts.votes, ...facts.results]
    .filter(({ kind }) => kind === 'general')
    .map(({ electionDate }) => electionDate);
  return [...new Set(days)].sort();
}

/**
 * The day of the vote an answer is about, or of its proof. Too few people filed for a vote that was
 * still to come where the proof lies shortly before one.
 */
function voteOf(reason: string, proof: string, facts: SeatFacts): string {
  const next =
    reason === 'too_few_filed' && proof.length === 10
      ? regularDays(facts).find((vote) => vote >= proof)
      : undefined;
  return next !== undefined && next <= moved(proof, { days: FILING_LEAD_DAYS })
    ? next
    : (lastDayOf(proof) ?? proof);
}
