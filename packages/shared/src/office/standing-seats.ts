import type { BUnnamedSeat } from '../bundle/unnamed-seats.ts';
import { DATED_UNNAMED_SEAT_REASONS } from '../constants/unnamed-seats.ts';
import type { UnnamedSeatReason } from '../constants/unnamed-seats.ts';
import { lastDayOf } from '../freshness/part-day.ts';
import { suffixConflict } from '../names/conflicts.ts';
import { nameKey } from '../names/name-key.ts';
import { nicknameHit } from '../names/nickname.ts';
import type { NicknamePairs } from '../names/nickname.ts';
import { parseName } from '../names/parse.ts';
import type { ElectionKind } from '../scoring/turnout-class.ts';
import { namesNoPerson } from './no-person.ts';
import { comparedKey, compareSeats, resultSeatLabel } from './seat-key.ts';

// Which reasons why a seat has no name still hold beside what is on file of its office. Four rules, and
// every doubt ends a reason: the seat is then one whose holder is not known.
//   Room    a reason needs a seat that no sitting holder and no named winner in term fills.
//   Seats   a label nobody can compare with the open holders' labels is no label.
//   Days    what came after the proof ends it.
//   Votes   a reason about one vote ends with a named winner of that vote or a later one.
// The API asks at every read, for results arrive without an edition; the loader asks the same of what
// it stages.

/** Somebody who holds or held a seat of the office. */
export type SeatHolderFact = {
  /** As the page names them; null where no name is on file. */
  name: string | null;
  seatLabel: string | null;
  since: string | null;
  /** The day of the list the holder stands on; a list without a day says nothing. */
  listedOn: string | null;
  /** The day they left; null for whoever sits, or where the day is not known. */
  until: string | null;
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
  /** How many seats the office has; null where it is not known. */
  seats: number | null;
  termYears: number | null;
  today: string;
  /** One entry for each person and seat. */
  holders: readonly (SeatHolderFact & { personKey: string })[];
  results: readonly SeatResultFact[];
  votes: readonly SeatVoteFact[];
  /** The known short forms of first names; without them only an equal name is one person's. */
  nicknames?: NicknamePairs;
};

type Asked = Pick<BUnnamedSeat, 'seat_label' | 'seats' | 'reason' | 'as_of' | 'checked_at'>;

export type SeatVerdict = {
  /** `no_room`: the seats are filled. `outlived`: something newer than the proof is known. */
  is: 'stands' | 'no_room' | 'outlived';
  /** The seat the answer speaks of; null where it has no label that can be told from the holders'. */
  seatLabel: string | null;
};

/** The reasons about one vote. */
const OF_ONE_VOTE: ReadonlySet<string> = new Set<UnnamedSeatReason>([
  'too_few_filed',
  'elected_not_named',
  'tie',
]);
/** The other reasons that are true of a day; those that a law proves have no such end. */
const OF_A_DAY: ReadonlySet<string> = new Set(
  DATED_UNNAMED_SEAT_REASONS.filter((reason) => !OF_ONE_VOTE.has(reason)),
);
/** The reasons that say somebody left the seat. */
const OF_AN_EMPTY_SEAT: ReadonlySet<string> = new Set<UnnamedSeatReason>([
  'vacant',
  'moved_to_other_office',
]);
/** The longest time between the last day to file and the vote: a proof so near before a vote is of that one. */
const FILING_LEAD_DAYS = 200;
/** The longest time between a vote and the paper that proves its result, or its winner's first day. */
const AFTER_VOTE_DAYS = 100;
/** The term of an office that states none, where a longer one is the doubt: winners may still sit. */
const LONGEST_USUAL_TERM_YEARS = 6;
/** The same where a shorter one is: the next vote for the seat may have passed. */
const SHORTEST_TERM_YEARS = 2;

/** A whole day moved by some days or months. */
function moved(day: string, by: { days?: number; months?: number }): string {
  const [year = 0, month = 1, date = 1] = day.split('-').map(Number);
  const at = new Date(Date.UTC(year, month - 1 + (by.months ?? 0), date + (by.days ?? 0)));
  return at.toISOString().slice(0, 10);
}

/** The first day a year, a month or a day may mean: a proof counts from there. */
const firstDayOf = (partDay: string): string => `${partDay}-01-01`.slice(0, 10);

const isPrimary = ({ kind }: { kind: ElectionKind }): boolean =>
  kind === 'primary' || kind === 'primary_runoff';

/** A primary fills a seat only where no vote of the office follows it. */
const decides = (vote: SeatVoteFact, votes: readonly SeatVoteFact[]): boolean =>
  !isPrimary(vote) ||
  !votes.some(
    (next) =>
      !isPrimary(next) &&
      next.electionDate > vote.electionDate &&
      next.electionDate <= moved(vote.electionDate, { days: FILING_LEAD_DAYS }),
  );

/** Whether one middle name is missing beside an initial, or is the other or its initial. */
function middlesAgree(a: string | null, b: string | null): boolean {
  const [x = '', y = ''] = [a, b].map((middle) => nameKey(middle, null) ?? '');
  const isInitial = x.length <= 1 || y.length <= 1;
  return x === y || (isInitial && (x.startsWith(y) || y.startsWith(x)));
}

/**
 * Whether two names are one person's for sure: equal but for a middle initial, a suffix or a known short
 * form of the first name. In doubt they are two, and the room is smaller.
 */
function samePersonName(a: string, b: string, nicknames: NicknamePairs): boolean {
  const wordsOf = (name: string) => (nameKey(name, null) ?? '').split(' ').sort().join(' ');
  if (wordsOf(a) === wordsOf(b)) {
    return true;
  }
  const [one, other] = [parseName(a), parseName(b)];
  const [first, last] = [nameKey(one.first, null), nameKey(null, one.last)];
  return (
    first !== null &&
    last !== null &&
    last === nameKey(null, other.last) &&
    (first === nameKey(other.first, null) ||
      nicknameHit(one.first, other.first, one.nickname, other.nickname, nicknames)) &&
    middlesAgree(one.middle, other.middle) &&
    !suffixConflict(one.suffix, other.suffix)
  );
}

const peopleOf = ({ winners }: SeatResultFact): string[] =>
  winners.filter((name) => !namesNoPerson(name));

/** Whether the term somebody won in a vote has not ended, as far as anybody can tell. */
function isInTerm(result: SeatResultFact, facts: SeatFacts): boolean {
  const months = Math.round((facts.termYears ?? LONGEST_USUAL_TERM_YEARS) * 12);
  return moved(beganBy(result), { months }) > facts.today;
}

/** The winner's first day; with none known, the last one it can usually be. */
const beganBy = ({ electionDate, takesOfficeOn }: SeatResultFact): string =>
  takesOfficeOn ?? moved(electionDate, { days: AFTER_VOTE_DAYS });

/**
 * Room: the seats that neither somebody who holds one now nor a named winner in term fills, each person
 * once. A winner may take the seat of somebody who still sits: the room is then smaller than it is.
 */
function roomOf(facts: SeatFacts, results: readonly SeatResultFact[]): number {
  const sitting = new Map(
    facts.holders.filter(({ open }) => open).map(({ personKey, name }) => [personKey, name]),
  );
  const named = [...sitting.values()].filter((name) => name !== null);
  const isOne = (a: string, b: string) => samePersonName(a, b, facts.nicknames ?? new Set());
  let coming = 0;
  for (const result of results) {
    if (!isInTerm(result, facts)) {
      continue;
    }
    for (const winner of peopleOf(result)) {
      // A row that ended before the new term began is the old term of somebody who was elected again.
      const hasLeft = facts.holders.some(
        ({ open, until, name }) =>
          !open &&
          until !== null &&
          until > beganBy(result) &&
          name !== null &&
          isOne(name, winner),
      );
      if (!hasLeft && !named.some((name) => isOne(name, winner))) {
        named.push(winner);
        coming += 1;
      }
    }
  }
  if (facts.seats === null) {
    // Nothing can be counted: a winner who is no holder may have the seat.
    return coming > 0 ? 0 : Number.POSITIVE_INFINITY;
  }
  return facts.seats - sitting.size - coming;
}

/** Which answers of an office stand, in their order. Those with a label take the room first. */
export function judgeUnnamedSeats(answers: readonly Asked[], facts: SeatFacts): SeatVerdict[] {
  const votes = [...facts.votes, ...facts.results].filter((vote, _, all) => decides(vote, all));
  const results = facts.results.filter((result) => decides(result, votes));
  const labels = [
    ...answers.map((answer) => answer.seat_label),
    ...facts.holders.map(({ seatLabel }) => seatLabel),
    ...facts.results.map(({ seat }) => resultSeatLabel(seat)),
  ];
  const open = facts.holders.filter((holder) => holder.open);
  const verdicts = answers.map((answer): SeatVerdict => {
    const beside = open.map(({ seatLabel }) => compareSeats(answer.seat_label, seatLabel, labels));
    const seatLabel = beside.includes('unknown') ? null : answer.seat_label;
    if (beside.includes('same')) {
      return { is: 'no_room', seatLabel };
    }
    const asked = { answer, seatLabel, labels, facts, results, votes };
    return { is: isOutlived(asked) ? 'outlived' : 'stands', seatLabel };
  });
  // Where the seat is certain, an empty one proved after the winner's first day is the newer fact: they
  // took the seat and left it. A first day nobody knows, or a proof that may lie before it, says nothing.
  const hasLeftSeat = ({ takesOfficeOn, seat }: SeatResultFact): boolean =>
    takesOfficeOn !== null &&
    verdicts.some(({ is, seatLabel }, at) => {
      const { reason = '', as_of = null } = answers[at] ?? {};
      const isOfSeat =
        facts.seats === 1 ||
        (seatLabel !== null &&
          comparedKey(seatLabel, labels) !== null &&
          compareSeats(seatLabel, resultSeatLabel(seat), labels) === 'same');
      return (
        is === 'stands' &&
        OF_AN_EMPTY_SEAT.has(reason) &&
        as_of !== null &&
        firstDayOf(as_of) > takesOfficeOn &&
        isOfSeat
      );
    });
  let room = roomOf(
    facts,
    results.filter((result) => !hasLeftSeat(result)),
  );
  for (const isLabelled of [true, false]) {
    verdicts.forEach((verdict, at) => {
      if (verdict.is !== 'stands' || (verdict.seatLabel !== null) !== isLabelled) {
        return;
      }
      const seats = answers[at]?.seats ?? 1;
      if (seats > room) {
        verdict.is = 'no_room';
      } else {
        room -= seats;
      }
    });
  }
  return verdicts;
}

/** Whether something newer than its proof is known of the seat an answer speaks of. */
function isOutlived(asked: {
  answer: Asked;
  seatLabel: string | null;
  labels: readonly (string | null)[];
  facts: SeatFacts;
  results: readonly SeatResultFact[];
  votes: readonly SeatVoteFact[];
}): boolean {
  const { answer, seatLabel, labels, facts, results, votes } = asked;
  const { reason } = answer;
  const proof = answer.as_of ?? answer.checked_at.slice(0, 10);
  const from = firstDayOf(proof);
  const seatOf = (other: string | null): 'same' | 'other' | 'unknown' =>
    facts.seats === 1 ? 'same' : compareSeats(seatLabel, other, labels);
  const seatOfResult = ({ seat }: SeatResultFact) => seatOf(resultSeatLabel(seat));
  const isOfOneVote = OF_ONE_VOTE.has(reason);

  const isTaken = facts.holders.some((holder) => {
    const day = holder.since ?? holder.listedOn;
    const seat = seatOf(holder.seatLabel);
    // Beside a reason about one vote the others of the board came too: the room says whether one is left.
    const isOfSeat = seat === 'same' || (seat === 'unknown' && !isOfOneVote);
    return day !== null && isOfSeat && (lastDayOf(day) ?? day) > from;
  });
  if (isTaken || (reason === 'not_elected' && facts.votes.length + facts.results.length > 0)) {
    return true;
  }

  if (!isOfOneVote) {
    const isWon = results.some(
      (result) =>
        result.electionDate > from &&
        (result.isWon || result.winners.length > 0) &&
        seatOfResult(result) !== 'other',
    );
    const isVoted = votes.some(
      ({ kind, electionDate: day }) =>
        // A primary names who runs; with a winner of the seat it is among the results above.
        !isPrimary({ kind }) &&
        day > from &&
        day < facts.today &&
        seatOfVote(day, results, seatOfResult) !== 'other',
    );
    return isWon || (OF_A_DAY.has(reason) && isVoted);
  }

  const vote = voteOf(reason, proof, votes);
  const isNamed = results.some((result) => {
    const seat = seatOfResult(result);
    // A named winner of a board without labels may have another seat: the room decides.
    const isOfSeat = seat === 'same' || (seat === 'unknown' && seatLabel !== null);
    return result.electionDate >= vote && peopleOf(result).length > 0 && isOfSeat;
  });
  // A vote after it, which the reason says nothing of. A regular one inside the term is of the other seats
  // of a staggered board, unless its result names this one. Any other vote is of an empty seat, as this
  // one is; of a board without labels the room counts the winners it names.
  const term = Math.round((facts.termYears ?? SHORTEST_TERM_YEARS) * 12);
  const turn = moved(vote, { months: term, days: -AFTER_VOTE_DAYS });
  const isOver =
    moved(vote, { months: term }) <= facts.today ||
    votes.some(({ kind, electionDate: day }) => {
      if (isPrimary({ kind }) || day <= vote || day > facts.today) {
        return false;
      }
      const seat = seatOfVote(day, results, seatOfResult);
      const isCounted =
        seatLabel === null &&
        results.some((result) => result.electionDate === day && peopleOf(result).length > 0);
      const mayBeOfSeat = kind === 'general' ? day >= turn : !isCounted;
      return seat === 'same' || facts.seats === 1 || (seat === 'unknown' && mayBeOfSeat);
    });
  return isNamed || isOver;
}

/** The seat a vote was for, as far as its results say. */
function seatOfVote(
  day: string,
  results: readonly SeatResultFact[],
  seatOfResult: (result: SeatResultFact) => 'same' | 'other' | 'unknown',
): 'same' | 'other' | 'unknown' {
  const seats = results.filter((result) => result.electionDate === day).map(seatOfResult);
  if (seats.includes('same')) {
    return 'same';
  }
  return seats.length > 0 && seats.every((seat) => seat === 'other') ? 'other' : 'unknown';
}

/**
 * The day of the vote a reason is about: one on the day or in the month of its proof; for too few names
 * the regular vote ahead; else the last vote shortly before. With none on file it is the proof's day.
 */
function voteOf(reason: string, proof: string, votes: readonly SeatVoteFact[]): string {
  const [first, last] = [firstDayOf(proof), lastDayOf(proof) ?? proof];
  const daysOf = (all: readonly SeatVoteFact[]): string[] =>
    all.map(({ electionDate }) => electionDate).sort();
  const days = daysOf(votes);
  const ahead = daysOf(votes.filter(({ kind }) => kind === 'general')).find((day) => day > last);
  return (
    days.find((day) => day >= first && day <= last) ??
    (reason === 'too_few_filed' &&
    ahead !== undefined &&
    ahead <= moved(last, { days: FILING_LEAD_DAYS })
      ? ahead
      : undefined) ??
    days.filter((day) => day < first && moved(day, { days: AFTER_VOTE_DAYS }) >= first).at(-1) ??
    first
  );
}
