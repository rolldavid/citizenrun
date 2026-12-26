import { dayNumber } from '../map/day-number.ts';
import type { ElectionView, OfficeDetail, OfficeSummary } from '../schemas/civic.ts';
import { isPastTermLimit } from './term-count.ts';

// The meaning of an open seat, in one place for every reader (L-office-summary step 8). The database
// says the same in one expression, which a test holds to this.

/** Why the seat up next is known to be open. */
export type OpenSeatReason = NonNullable<OfficeSummary['openSeat']>;

/** Whether a source says that a seat is open, or a count of our own makes it likely. */
export type OpenSeatCertainty = 'certain' | 'likely';

/**
 * How sure an open seat is: a source states a vacancy, while a term limit is counted here and a
 * holder is only missing from the list of candidates. Every page takes its words from this.
 */
export function openSeatCertainty(reason: OpenSeatReason): OpenSeatCertainty {
  return reason === 'vacant' ? 'certain' : 'likely';
}

/** How long after its election most terms begin at the latest, the middle of January after one in November. */
export const TERM_BEGINS_WITHIN_DAYS = 75;

/**
 * How long after its election any term begins at the latest. Some county offices turn over in March,
 * July or September after a vote in November, and none on file in more than eleven months.
 */
export const ANY_TERM_BEGINS_WITHIN_DAYS = 366;

/** How long after the cited first day of a term a hand-over may be dated. */
export const TURNOVER_SLACK_DAYS = 14;

/** What is known of an office's seats. */
export type OpenSeatOffice = {
  seats: number;
  seatsKnown: boolean;
  bodySize: number | null;
  vacantSeatsUpNext: number | null;
  /** The last day of the office's government; null while it has none. */
  endedOn: string | null;
  /** When someone last left a seat of the office; null when not known. */
  leftOn: string | null;
} & Pick<OfficeDetail, 'termYears' | 'termLimitTerms'> &
  Choices;

/** The votes that put someone in the office, around today. */
export type Choices = {
  /** The day of the last one held; null where none is on file. */
  lastChoice: string | null;
  /** The cited first day of the terms it filled; null where that is not known. */
  termsBegan: string | null;
  /** The first one still to come; null where none is on file. */
  nextChoice: { day: string; special: boolean } | null;
};

/** What is known of someone who holds, or held, a seat of the office. */
export type OpenSeatHolder = {
  until: string | null;
  /** The last day of their term, where it ended by law with no successor on file. */
  termEndedOn: string | null;
  /** The first day of their unbroken time in the seat. */
  since: string | null;
  /** The day the next term of their seat begins. */
  termEnd: string | null;
  /** Whether the result of the office's last choice names them as a winner. */
  wonLastChoice: boolean;
  seatUpNext: boolean | null;
  termLimited: boolean | null;
  /** The term limit is a count of our own, which no source states. */
  termCounted: boolean;
  notRunning: boolean | null;
};

/**
 * The last vote held and the first to come that put someone in the office: a general election, its
 * runoff, a special election, and a primary that elects outright. The day of a vote is still to come.
 */
export function choicesOf(
  votes: readonly (Pick<ElectionView, 'electionDate' | 'kind'> & {
    electsOutright: boolean | null;
    /** What a result of the vote says of the first day of its terms; null where it is not known. */
    takesOfficeOn?: string | null;
  })[],
  /** The office's own calendar day, YYYY-MM-DD. */
  today: string,
): Choices {
  const found: Choices = { lastChoice: null, termsBegan: null, nextChoice: null };
  const began: (string | null)[] = [];
  for (const { electionDate: day, kind, electsOutright, takesOfficeOn } of votes) {
    const special = kind === 'special';
    const chooses =
      special ||
      kind === 'general' ||
      kind === 'general_runoff' ||
      (kind === 'primary' && electsOutright === true);
    if (!chooses) continue;
    if (day < today) {
      if (found.lastChoice === null || day > found.lastChoice) {
        found.lastChoice = day;
        began.length = 0;
      }
      if (day === found.lastChoice && takesOfficeOn !== undefined) began.push(takesOfficeOn);
    } else if (found.nextChoice === null || day < found.nextChoice.day) {
      found.nextChoice = { day, special };
    } else if (day === found.nextChoice.day && special) {
      found.nextChoice.special = true;
    }
  }
  // Several contests of one day: all have begun on the last of their days, once each is known.
  const known = began.filter((day) => day !== null).sort();
  if (known.length === began.length) found.termsBegan = known.at(-1) ?? null;
  return found;
}

/**
 * Whether `day` is known to be later than the terms the last vote filled began. Until they do a seat
 * changes hands because the vote was held, and no change says anything of the next one. Where the
 * law's first day is not on file, only a day that no term begins as late as is known to be.
 */
function isAfterTurnover(day: string | null, { lastChoice, termsBegan }: Choices): boolean {
  if (day === null || lastChoice === null) return false;
  const sinceVote = dayNumber(day) - dayNumber(lastChoice);
  if (termsBegan === null) return sinceVote > ANY_TERM_BEGINS_WITHIN_DAYS;
  return (
    sinceVote > TERM_BEGINS_WITHIN_DAYS &&
    dayNumber(day) - dayNumber(termsBegan) > TURNOVER_SLACK_DAYS
  );
}

/**
 * Whether voters are known not to have chosen yet who follows the holder. Once they have, that the
 * holder may not or will not run again says nothing of the seat: the next one is elected. False also
 * where it is not known whom the last vote chose, and where neither a vote held nor the end of the
 * term is on file. No time that passes makes it true.
 */
function awaitsChoice(office: OpenSeatOffice, holder: OpenSeatHolder, today: string): boolean {
  const { lastChoice, nextChoice } = office;
  const { since, termEnd, wonLastChoice } = holder;
  if (termEnd !== null) {
    if (termEnd <= today) return false;
    if (nextChoice !== null) return nextChoice.day <= termEnd;
    // No vote is on file: the one for the next term is still to come if none held by today can fill it.
    return (
      lastChoice === null && dayNumber(termEnd) - dayNumber(today) > ANY_TERM_BEGINS_WITHIN_DAYS
    );
  }
  return lastChoice !== null && (wonLastChoice || isAfterTurnover(since, office));
}

/**
 * The same of a vacant seat: a special election is to come, or someone left after the terms of the
 * last vote began. Of a vacancy with no day, or with no vote on file before it, nobody knows whether
 * a vote has filled the seat since.
 */
function vacancyAwaitsChoice(office: OpenSeatOffice): boolean {
  return office.nextChoice?.special === true || isAfterTurnover(office.leftOn, office);
}

/** Whether what is known of the holder speaks for the seat up next: they hold it, in their term. */
export function holdsSeatUpNext(
  office: OpenSeatOffice,
  holder: OpenSeatHolder,
  /** The office's own calendar day, YYYY-MM-DD. */
  today: string,
): boolean {
  const single =
    office.seatsKnown && office.seats === 1 && (office.bodySize === null || office.bodySize === 1);
  return (
    holder.until === null &&
    (holder.termEndedOn === null || holder.termEndedOn >= today) &&
    (single || holder.seatUpNext === true)
  );
}

/**
 * Why the seat up next is open on `today`: it is vacant, else its holder has reached the term limit,
 * else its holder is known not to run, and in each case voters have not yet chosen who follows. A
 * limit of our own count is not one for a holder who is past it. Null where nothing says so, which is
 * never "not open": it is not known. A government that ended has no seat to call open.
 */
export function openSeatOf(
  office: OpenSeatOffice,
  holders: readonly OpenSeatHolder[],
  today: string,
): OpenSeatReason | null {
  if (office.endedOn !== null && office.endedOn <= today) return null;
  if (
    office.vacantSeatsUpNext !== null &&
    office.vacantSeatsUpNext >= 1 &&
    vacancyAwaitsChoice(office)
  ) {
    return 'vacant';
  }
  const upNext = holders.filter(
    (holder) => holdsSeatUpNext(office, holder, today) && awaitsChoice(office, holder, today),
  );
  const limited = upNext.some(
    (holder) =>
      holder.termLimited === true &&
      !(holder.termCounted && isPastTermLimit(holder, office, today)),
  );
  if (limited) return 'term_limited';
  return upNext.some((holder) => holder.notRunning === true) ? 'not_running' : null;
}
