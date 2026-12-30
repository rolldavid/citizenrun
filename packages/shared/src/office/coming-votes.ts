import { assertNever } from '../errors.ts';
import { formatDate } from '../i18n/format/date.ts';
import type { DateStyle } from '../i18n/format/date.ts';
import type { TFunction } from '../i18n/format/t-function.ts';
import type { ElectionView, OfficeDetail } from '../schemas/civic.ts';
import { filledAt } from '../text/filled-at.ts';
import { sentOrNull } from '../text/sent-or-null.ts';
import { daysUntil, localDateTimeIn } from '../time/days-until.ts';
import { officeFilingStanding } from '../time/filing-standing.ts';
import type { OfficeFiling } from '../time/filing-standing.ts';

type VoteFacts = Pick<
  ElectionView,
  'electionDate' | 'electionDateMeta' | 'kind' | 'candidatesCount'
>;

/** One day on which voters decide on an office, by its kind. */
export type ComingVote<E extends VoteFacts = ElectionView> = {
  election: E;
  /** The day was worked out from past elections: it is expected, not set. */
  expected: boolean;
  /** A runoff with nobody in it yet: it is held only where the vote before it settles nothing. */
  ifNeeded: boolean;
};

const isRunoff = (kind: ElectionView['kind']): boolean =>
  kind === 'primary_runoff' || kind === 'general_runoff';

/**
 * Every day on which voters decide on an office from `today` on, the soonest first: the races, whose
 * first is `nextVoteOf`, and the votes to keep a holder, each after a race of its day. The parties'
 * primaries of one day are one. A day no source states is left out, and so is a vote after the last
 * day of the office's government.
 */
export function comingVotesOf<E extends VoteFacts>(
  elections: readonly E[],
  /** The office's own calendar day, YYYY-MM-DD: the day of a vote still counts. */
  today: string,
  /** The last day of the office's government; null while it has none. */
  endedOn: string | null = null,
): ComingVote<E>[] {
  const votes = new Map<string, ComingVote<E>>();
  for (const election of elections) {
    const { electionDate, electionDateMeta, kind, candidatesCount } = election;
    if (
      electionDateMeta === null ||
      electionDate < today ||
      (endedOn !== null && electionDate > endedOn)
    ) {
      continue;
    }
    const key = `${electionDate} ${kind}`;
    const known = votes.get(key);
    const ifNeeded = isRunoff(kind) && candidatesCount === 0;
    if (known === undefined) {
      votes.set(key, { election, expected: electionDateMeta.derived !== undefined, ifNeeded });
    } else {
      known.ifNeeded &&= ifNeeded;
    }
  }
  const order = ({ election }: ComingVote<E>): string =>
    `${election.electionDate} ${election.kind === 'retention' ? '1' : '0'}`;
  // The sort is stable: of two races on one day, the first as they are given.
  return [...votes.values()].sort((a, b) =>
    order(a) === order(b) ? 0 : order(a) < order(b) ? -1 : 1,
  );
}

/** The vote a filing is for: the first of its race, or none, and the votes of other races before it. */
export type RaceVote<E extends VoteFacts = ElectionView> = {
  vote: ComingVote<E> | null;
  /** The first vote of another race that comes sooner; null where there is none. */
  before: ComingVote<E> | null;
};

/**
 * Which of the coming votes, the soonest first, belongs to the race that `filed` is of: its own day,
 * or the primary that comes before it. A vote that settles a race ends it, so what is filed for after
 * it is another one.
 */
export function raceVoteOf<E extends VoteFacts>(
  votes: readonly ComingVote<E>[],
  filed: Pick<ElectionView, 'electionDate' | 'kind'>,
): RaceVote<E> {
  let vote: ComingVote<E> | null = null;
  let before: ComingVote<E> | null = null;
  for (const each of votes) {
    const { electionDate, kind } = each.election;
    if (electionDate > filed.electionDate) {
      break;
    }
    if (electionDate === filed.electionDate && kind === filed.kind) {
      return { vote: vote ?? each, before };
    }
    if (kind === 'primary' || kind === 'primary_runoff') {
      vote ??= each;
    } else {
      before ??= vote ?? each;
      vote = null;
    }
  }
  return { vote, before };
}

/**
 * Whether people can be expected among the candidates of an office: while somebody can file, or a
 * vote between people is coming. Only then does a page say that no candidate is listed yet. Not
 * while the last ballot stands and only its runoff is to come: its people are on that ballot.
 */
export function candidatesExpected(
  office: Pick<
    OfficeDetail,
    'filingStatus' | 'upcomingElections' | 'retiredAt' | 'jurisdiction' | 'lastBallot'
  > & { endedOn?: string | null },
  now: Date,
): boolean {
  const endedOn = office.endedOn ?? null;
  if (office.retiredAt !== null || endedOn !== null) {
    return false;
  }
  const today = localDateTimeIn(office.jurisdiction.timezone, now).date;
  const hasBallot = sentOrNull(office.lastBallot) !== null;
  return (
    office.filingStatus === 'open' ||
    comingVotesOf(office.upcomingElections, today).some(
      ({ election: { kind } }) => kind !== 'retention' && !(hasBallot && isRunoff(kind)),
    )
  );
}

/**
 * Whether people file for the next vote of an office and the day it closes is not on file: the page
 * says so under the vote, as every row and card does. Nobody files for a runoff or a retention vote,
 * nor for a seat that a party fills.
 */
export function closingDayNotKnown(
  office: OfficeFiling &
    Pick<OfficeDetail, 'nextElection' | 'partySelection' | 'retiredAt'> & {
      endedOn?: string | null;
    },
  now: Date,
): boolean {
  const kind = office.nextElection?.kind ?? null;
  return (
    kind !== null &&
    kind !== 'retention' &&
    !isRunoff(kind) &&
    office.retiredAt === null &&
    sentOrNull(office.endedOn) === null &&
    filledAt(office) === null &&
    officeFilingStanding(office, now).state === 'unknown'
  );
}

/** From this many days before a vote on, the page that says where to vote is worth a look. */
export const WHERE_TO_VOTE_DAYS = 120; // L-voting-page

/** The page of the state that says where to vote, while the next vote is near; else null. */
export function whereToVoteUrl(
  voterInfoUrl: string | null,
  votes: readonly { election: Pick<ElectionView, 'electionDate'> }[],
  /** The office's own zone; null reads as the fallback zone. */
  zone: string | null,
  now: Date,
): string | null {
  const [next] = votes;
  return next !== undefined &&
    daysUntil(next.election.electionDate, zone, now) <= WHERE_TO_VOTE_DAYS
    ? voterInfoUrl
    : null;
}

/** What voters do on the day, in words: "General election", "Retention vote". */
export function voteKindText(kind: ElectionView['kind'], t: TFunction): string {
  switch (kind) {
    case 'primary':
      return t('office:vote.kind.primary');
    case 'primary_runoff':
      return t('office:vote.kind.primaryRunoff');
    case 'general':
      return t('office:vote.kind.general');
    case 'general_runoff':
      return t('office:vote.kind.generalRunoff');
    case 'special':
      return t('office:vote.kind.special');
    case 'retention':
      return t('office:vote.kind.retention');
    default:
      return assertNever(kind);
  }
}

/** The kind of a coming vote, with the words of a runoff that may not be held. */
export function comingVoteKind(vote: ComingVote<VoteFacts>, t: TFunction): string {
  const kind = voteKindText(vote.election.kind, t);
  return vote.ifNeeded ? t('office:vote.ifNeeded', { kind }) : kind;
}

/** The day of a coming vote where it stands alone; one that was worked out is said as expected. */
export function comingVoteDay(
  vote: ComingVote<VoteFacts>,
  t: TFunction,
  locale: string,
  style: DateStyle,
): string {
  const date = formatDate(vote.election.electionDate, locale, style);
  return vote.expected ? t('office:vote.dayExpected', { date }) : t('office:vote.day', { date });
}

/** A coming vote as one line, the same on the app's page and the public page: the kind, then the day. */
export function comingVoteLine(
  vote: ComingVote<VoteFacts>,
  t: TFunction,
  locale: string,
  style: DateStyle,
): string {
  const words = {
    kind: comingVoteKind(vote, t),
    date: formatDate(vote.election.electionDate, locale, style),
  };
  return vote.expected ? t('office:vote.lineExpected', words) : t('office:vote.line', words);
}
