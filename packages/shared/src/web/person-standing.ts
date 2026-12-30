// Which race or seat a person is named by, on their page in the app and on their public page: its
// head, its description, its hero and its preview image (D-1144).
import { assertNever } from '../errors.ts';
import type { ElectionKind } from '../scoring/turnout-class.ts';
import type { CandidacyStatus } from '../schemas/civic.ts';
import { sentOrNull } from '../text/sent-or-null.ts';
import { daysUntil } from '../time/days-until.ts';
import { termRunOut } from '../time/term.ts';
import type { SeatTerm } from '../time/term.ts';

type Race<O> = { status: CandidacyStatus; electionDate: string; office: O };
type Seat<O> = SeatTerm & {
  current: boolean;
  termEndedOn: string | null;
  timezone?: string | null;
  office: O;
};

/** What the sentence about a person says of the office they are named by (D-356). */
export type PersonStatus =
  | 'committee'
  | 'filed'
  | 'won'
  | 'holds'
  /** The seat's last day has passed and nothing says that the term ended. */
  | 'term_ran'
  | 'term_ended'
  | 'none';

export type PersonStanding<O, C = Race<O>> = {
  status: PersonStatus;
  /** The office the person is named by; null for a person with no race and no seat. */
  office: O | null;
  /** The race the office is named by; null when it is the seat held. */
  race: C | null;
  /** The day a `term_ran` ran to; null where it cannot be stated, absent for every other status. */
  ranTo?: string | null;
};

/** The statuses of someone who stands in a race that has not been decided. */
const STANDS: ReadonlySet<CandidacyStatus> = new Set([
  'filed',
  'qualified',
  'on_ballot',
  'advanced',
]);

/** From the start of an election's day, in UTC, to the end of it in the last place that votes. */
const ELECTION_DAY_MS = 36 * 60 * 60 * 1000;

/** Whether an election's day is over in every place that votes in it. */
export function electionOver(electionDate: string, now: Date): boolean {
  return now.getTime() >= Date.parse(electionDate) + ELECTION_DAY_MS;
}

/**
 * The race the person stands in now: of those they filed for and did not leave, whose election is not
 * over, the next one (D-1146). A race that was lost or left, or a committee for a later year, does not
 * hide it. A committee registration is no filing, and nobody runs in an election that was held.
 */
export function currentRace<C extends { status: CandidacyStatus; electionDate: string }>(
  /** In the person read's order, which decides between two races of one day. */
  person: { candidacies: readonly C[] },
  now: Date,
): C | null {
  return person.candidacies.reduce<C | null>(
    (next, race) =>
      STANDS.has(race.status) &&
      !electionOver(race.electionDate, now) &&
      (next === null || race.electionDate < next.electionDate)
        ? race
        : next,
    null,
  );
}

/**
 * How long somebody an election chose, or may have, stands for the office they do not hold yet: after the
 * first day in it, or after the election with none known (L-incoming-winners, T-person_facts).
 */
export const INCOMING_WINNER_DAYS = 100;

const PRIMARIES: ReadonlySet<ElectionKind> = new Set(['primary', 'primary_runoff']);

/**
 * The race a person won whose term has not begun: the newest one, after its election day, until they
 * hold the seat by a term that began after it or the term they were in has run out. With neither
 * known it ends `INCOMING_WINNER_DAYS` after the election. A primary gives nobody an office.
 */
export function incomingRace<C extends Race<{ id: string }> & { electionKind: ElectionKind }>(
  person: { candidacies: readonly C[]; seats: ReadonlyArray<Seat<{ id: string }>> },
  now: Date,
): C | null {
  const begun = (race: C): boolean =>
    person.seats.some(
      (seat) =>
        seat.current &&
        seat.office.id === race.office.id &&
        ((sentOrNull(seat.since) ?? '') > race.electionDate ||
          sentOrNull(seat.termEndedOn) !== null ||
          termRunOut(seat, sentOrNull(seat.timezone), now) !== null),
    );
  const won = person.candidacies.filter(
    (race) =>
      race.status === 'won' &&
      !PRIMARIES.has(race.electionKind) &&
      electionOver(race.electionDate, now) &&
      -daysUntil(race.electionDate, null, now) <= INCOMING_WINNER_DAYS &&
      !begun(race),
  );
  return won.reduce<C | null>(
    (newest, race) => (newest === null || race.electionDate > newest.electionDate ? race : newest),
    null,
  );
}

/**
 * Whether the person keeps, by the race they won, a seat they held before it: they sit in that office
 * since a day before the election. With no start on file, or a year alone that the election falls in,
 * they may be the newcomer, listed already.
 */
export function electedAgain(
  person: { seats: ReadonlyArray<Seat<{ id: string }>> },
  won: Race<{ id: string }>,
): boolean {
  return person.seats.some((seat) => {
    const since = sentOrNull(seat.since);
    return (
      seat.current &&
      seat.office.id === won.office.id &&
      since !== null &&
      // A start is a day, a month or a year: compared by as much as is known of it.
      since < won.electionDate.slice(0, since.length)
    );
  });
}

function statusOfRace(status: CandidacyStatus): PersonStatus {
  switch (status) {
    case 'committee_registered':
      return 'committee';
    case 'filed':
    case 'qualified':
    case 'on_ballot':
    case 'advanced':
      return 'filed';
    case 'won':
      return 'won';
    case 'withdrawn':
    case 'disqualified':
    case 'lost':
      return 'none';
    default:
      return assertNever(status);
  }
}

/** The race the person stands in now, else the seat they hold, else the race they last stood in. */
export function personStanding<O, C extends Race<O>>(
  person: { candidacies: readonly C[]; seats: ReadonlyArray<Seat<O>> },
  now: Date,
): PersonStanding<O, C> {
  const race = currentRace(person, now);
  const seat = person.seats.find((entry) => entry.current);
  if (race === null && seat !== undefined) {
    const held = { office: seat.office, race: null };
    if (sentOrNull(seat.termEndedOn) !== null) {
      return { status: 'term_ended', ...held };
    }
    const ran = termRunOut(seat, sentOrNull(seat.timezone), now);
    return ran === null
      ? { status: 'holds', ...held }
      : { status: 'term_ran', ...held, ranTo: ran.on };
  }
  const named = race ?? person.candidacies[0];
  return named === undefined
    ? { status: 'none', office: null, race: null }
    : { status: statusOfRace(named.status), office: named.office, race: named };
}
