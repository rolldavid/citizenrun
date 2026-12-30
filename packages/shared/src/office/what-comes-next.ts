import type { ElectionView, OfficeDetail, OfficeSummary } from '../schemas/civic.ts';
import { seatsNotKnown } from '../text/seats-known.ts';
import { sentOrNull } from '../text/sent-or-null.ts';
import { daysUntil, localDateTimeIn } from '../time/days-until.ts';
import { officeFilingStanding } from '../time/filing-standing.ts';
import { comingVotesOf } from './coming-votes.ts';

// What comes next for an office or for the seat of one person: the day to file or the vote. An office
// can have a race whose filing is over and another that people can still file for, so a day to file is
// only ever said with the vote it is for.

type VoteDay = Pick<ElectionView, 'electionDate' | 'kind'>;

export type ComesNext<V> =
  /** The day filing opens or closes, with the first vote of its race where that day is known. */
  | { next: 'filing'; vote: V | null }
  /**
   * A vote. `isFiled`: the filing that was given is the one for this race, so what is known of it is
   * said with the vote; else it is for a later race. `isTheirs`: the person's own seat is in the
   * vote; null where the data does not say so.
   */
  | { next: 'vote'; vote: V; isFiled: boolean; isTheirs: boolean | null }
  | { next: 'nothing' };

/** The most days from a primary to the vote it is for. */
const PRIMARY_BEFORE_DAYS = 366;

const isPrimary = (kind: ElectionView['kind']): boolean =>
  kind === 'primary' || kind === 'primary_runoff';

/** Whether a vote before the day of `filed` is a stage of the same race: a primary of that cycle. */
function isStageOf(vote: VoteDay, filed: VoteDay): boolean {
  return (
    isPrimary(vote.kind) &&
    !isPrimary(filed.kind) &&
    daysUntil(filed.electionDate, null, new Date(`${vote.electionDate}T12:00:00Z`)) <=
      PRIMARY_BEFORE_DAYS
  );
}

/** The first vote of the race that is filed for, and the first vote of another race before it. */
function raceOf<V extends { election: VoteDay }>(
  votes: readonly V[],
  filed: VoteDay,
): { vote: V | null; before: V | null } {
  let vote: V | null = null;
  let before: V | null = null;
  for (const each of votes) {
    const { election } = each;
    if (election.electionDate > filed.electionDate) {
      break;
    }
    if (election.electionDate === filed.electionDate && election.kind === filed.kind) {
      return { vote: vote ?? each, before };
    }
    if (isStageOf(election, filed)) {
      vote ??= each;
    } else {
      // A vote that settles a race ends it: the primary before it was its own.
      before ??= vote ?? each;
      vote = null;
    }
  }
  return { vote, before };
}

/**
 * What comes next: the day to file, or the vote. A vote of another race that is held before the day
 * to file comes first; the days to file for a later race come before a vote only where they fall
 * before it, and with their own vote. With a person's seat it is the next vote of the office, and
 * nothing where their seat is known not to be in it.
 */
export function whatComesNext<V extends { election: VoteDay }>({
  votes,
  filed,
  filingDay,
  isSeatUp,
}: {
  /** The votes to come, the soonest first. */
  votes: readonly V[];
  /** The election that can be filed for; null where there is none. */
  filed: VoteDay | null;
  /** The day its filing opens or closes, YYYY-MM-DD, while that is still ahead; else null. */
  filingDay: string | null;
  /** For one person: whether their seat is filled at the office's next election. */
  isSeatUp?: boolean | null;
}): ComesNext<V> {
  const isTheirs = isSeatUp ?? null;
  if (isTheirs === false) {
    return { next: 'nothing' };
  }
  const { vote, before } =
    filed === null ? { vote: votes[0] ?? null, before: null } : raceOf(votes, filed);
  if (before !== null && (filingDay === null || filingDay >= before.election.electionDate)) {
    return { next: 'vote', vote: before, isFiled: false, isTheirs };
  }
  if (filingDay !== null) {
    return { next: 'filing', vote };
  }
  return vote === null ? { next: 'nothing' } : { next: 'vote', vote, isFiled: true, isTheirs };
}

/** A vote as a list's office says it. */
export type SummaryVote = {
  election: VoteDay;
  /** The day was worked out from past elections: it is expected, not set. */
  expected: boolean;
};

/** What comes next for an office as a list or a picture has it. */
export function officeComesNext(office: OfficeSummary, now: Date): ComesNext<SummaryVote> {
  const { nextElection: filed, nextVote } = office;
  const votes: SummaryVote[] =
    nextVote === null ? [] : [{ election: nextVote, expected: nextVote.expected }];
  if (
    filed !== null &&
    (nextVote?.electionDate !== filed.electionDate || nextVote.kind !== filed.kind)
  ) {
    votes.push({ election: filed, expected: false });
    votes.sort((a, b) => (a.election.electionDate < b.election.electionDate ? -1 : 1));
  }
  const { state } = officeFilingStanding(office, now);
  const closesOn = office.filingDeadline?.date ?? null;
  return whatComesNext({
    votes,
    filed,
    filingDay:
      state === 'opens'
        ? (sentOrNull(office.filingOpens) ?? closesOn)
        : state === 'open' || state === 'closes'
          ? closesOn
          : null,
  });
}

/** The next vote of the office somebody holds, as their own page says it. */
export type SeatVote = Pick<ElectionView, 'electionDate' | 'electionDateMeta' | 'kind'> & {
  /** Whether their own seat is in it; null where the data does not say so. */
  isTheirs: boolean | null;
};

/**
 * Whether the seat of a holder is filled at the next election of the office, from what is on file for
 * each seat they hold there; null where it is not known. The one seat of an office always is.
 */
function isSeatUp(isOnlySeat: boolean, seats: readonly (boolean | null)[]): boolean | null {
  if (seats.includes(true)) {
    return true;
  }
  if (seats.length > 0 && seats.every((each) => each === false)) {
    return false;
  }
  return isOnlySeat ? true : null;
}

/**
 * The next vote of the office a person holds; null where none is known, and where their seat is known
 * not to be in it. A special election of a board may be for the seat of another member.
 */
export function seatVoteOf(
  office: Pick<
    OfficeDetail,
    'seats' | 'seatsKnown' | 'bodySize' | 'upcomingElections' | 'endedOn' | 'jurisdiction'
  >,
  /** `officeholders.seat_up_next` of each seat they hold there. */
  seats: readonly (boolean | null)[],
  now: Date,
): SeatVote | null {
  const today = localDateTimeIn(office.jurisdiction.timezone, now).date;
  const isOnlySeat =
    !seatsNotKnown(office) &&
    office.seats === 1 &&
    (office.bodySize === null || office.bodySize === 1);
  const comes = whatComesNext({
    votes: comingVotesOf(office.upcomingElections, today, sentOrNull(office.endedOn)),
    filed: null,
    filingDay: null,
    isSeatUp: isSeatUp(isOnlySeat, seats),
  });
  if (comes.next !== 'vote') {
    return null;
  }
  const { electionDate, electionDateMeta, kind } = comes.vote.election;
  const isOfAnother = kind === 'special' && !isOnlySeat;
  return { electionDate, electionDateMeta, kind, isTheirs: isOfAnother ? null : comes.isTheirs };
}
