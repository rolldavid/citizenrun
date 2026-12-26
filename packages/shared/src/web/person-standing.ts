// Which race or seat a person is named by, on their page in the app and on their public page: its
// head, its description, its hero and its preview image (D-1144).
import { assertNever } from '../errors.ts';
import type { CandidacyStatus } from '../schemas/civic.ts';
import { sentOrNull } from '../text/sent-or-null.ts';

type Race<O> = { status: CandidacyStatus; electionDate: string; office: O };
type Seat<O> = { current: boolean; termEndedOn: string | null; office: O };

/** What the sentence about a person says of the office they are named by (D-356). */
export type PersonStatus = 'committee' | 'filed' | 'won' | 'holds' | 'term_ended' | 'none';

export type PersonStanding<O, C = Race<O>> = {
  status: PersonStatus;
  /** The office the person is named by; null for a person with no race and no seat. */
  office: O | null;
  /** The race the office is named by; null when it is the seat held. */
  race: C | null;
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

/**
 * The race the person stands in now: the newest candidacy, filed and not over, whose election has
 * not passed. A committee registration is no filing, and nobody runs in an election that was held.
 */
export function currentRace<C extends { status: CandidacyStatus; electionDate: string }>(
  /** Newest election first, as the person read sends them. */
  person: { candidacies: readonly C[] },
  now: Date,
): C | null {
  const [newest] = person.candidacies;
  return newest !== undefined &&
    STANDS.has(newest.status) &&
    now.getTime() < Date.parse(newest.electionDate) + ELECTION_DAY_MS
    ? newest
    : null;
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
    const status = sentOrNull(seat.termEndedOn) === null ? 'holds' : 'term_ended';
    return { status, office: seat.office, race: null };
  }
  const named = race ?? person.candidacies[0];
  return named === undefined
    ? { status: 'none', office: null, race: null }
    : { status: statusOfRace(named.status), office: named.office, race: named };
}
