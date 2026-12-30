// The people of an office's race in words: how far a filing got, and who was on the last ballot.
import { formatDate } from '../i18n/format/date.ts';
import { formatNumber } from '../i18n/format/number.ts';
import type { TFunction } from '../i18n/format/t-function.ts';
import { outcomeOnFile, wereOnBallot } from '../office/last-ballot.ts';
import type { CandidacyView, OfficeDetail, PersonSummary } from '../schemas/index.ts';
import { sentOrNull } from '../text/sent-or-null.ts';
import { filingDay } from '../time/status-day.ts';
import { partyFactsOf } from './depth.ts';
import type { OfficeDepth, PartyFacts } from './depth.types.ts';
import { joinDots, partyWords } from './words.ts';
import type { PageCtx } from './words.ts';

/** The rows of the last ballot drawn at first; the rest are one tap away. */
const FIRST_ROWS = 5;

/** The people who say that they run whom the page of an office lists before the full list. */
export const DECLARED_RUNNERS_ON_OFFICE_PAGE = 20;

/**
 * How many rows stand in the place of the people who say that they run until the app has read them
 * (D-1201): one for each the page would list. The number itself is never said.
 */
export function runnersAwaited(office: Pick<OfficeDetail, 'declaredRunnersCount'>): number {
  return Math.min(office.declaredRunnersCount, DECLARED_RUNNERS_ON_OFFICE_PAGE);
}

/** How far a filing got, in words: "Filed Nov 12", "Qualified", "Withdrawn". */
export function candidacyWords(candidacy: CandidacyView, t: TFunction, ctx: PageCtx): string {
  switch (candidacy.status) {
    case 'committee_registered':
      // A registered committee is not a filing, and is never worded as one.
      return t('office:candidate.committee');
    case 'filed': {
      const filed = filingDay(candidacy);
      return filed === null
        ? t('common:candidacy.filed')
        : t('office:candidate.filedOn', { date: formatDate(filed, ctx.locale, 'short') });
    }
    case 'qualified':
      return t('common:candidacy.qualified');
    case 'on_ballot':
      return t('common:candidacy.onBallot');
    case 'advanced':
      return t('common:candidacy.advanced');
    case 'withdrawn':
      return t('common:candidacy.withdrawn');
    case 'disqualified':
      return t('common:candidacy.disqualified');
    case 'won':
      return t('common:candidacy.won');
    case 'lost':
      return t('common:candidacy.lost');
    default: {
      // A status this build does not know is stored data, shown as it is sent.
      const sent: string = candidacy.status;
      return sent.replaceAll('_', ' ');
    }
  }
}

/** The line under a candidate's name: how far the filing got, and the party in words. */
export function candidateLine(
  candidacy: CandidacyView,
  party: PartyFacts | null,
  t: TFunction,
  ctx: PageCtx,
): string {
  return joinDots(
    [candidacyWords(candidacy, t, ctx), ...(party === null ? [] : [partyWords(party, t)])].filter(
      (part): part is string => part !== null,
    ),
    t,
  );
}

/**
 * The party of each filed candidate as the race's ballot reads it: from the page's depth facts,
 * and for a candidate of a later page, from the person's own party under the same ballot.
 */
export function candidatePartyOf(
  office: OfficeDetail,
  depth: OfficeDepth,
): (candidacy: CandidacyView) => PartyFacts {
  const known = new Map(depth.candidates.map((each) => [each.candidacyId, each.party]));
  return (candidacy) => known.get(candidacy.id) ?? partyFactsOf(candidacy.person, office.partisan);
}

export type LastBallotWords = {
  title: string;
  /** The day of the vote, and that its result, or only its count, is not known yet. */
  line: string;
  /** Each person, with the party the ballot read. */
  people: { person: PersonSummary; party: string | null }[];
  /** The way to the rest; null where every row is drawn. */
  showAll: string | null;
  /** How many people the answer holds back, once every row is drawn; null for none. */
  more: string | null;
};

/**
 * The people of the last ballot while its result is not known, by name, with no status, so nobody
 * is said to have won or lost. They are said to have been on the ballot only where each is on file
 * as on it; else they filed. Null for none.
 */
export function lastBallotWords(
  office: OfficeDetail,
  t: TFunction,
  ctx: PageCtx,
  all: boolean,
): LastBallotWords | null {
  const ballot = sentOrNull(office.lastBallot);
  if (ballot === null) {
    return null;
  }
  const { people, peopleCount, electionDate } = ballot;
  const date = formatDate(electionDate, ctx.locale, 'long');
  const shown = all ? people : people.slice(0, FIRST_ROWS);
  return {
    title: wereOnBallot(ballot) ? t('office:lastBallot.onBallot') : t('office:lastBallot.filed'),
    line: outcomeOnFile(ballot)
      ? t('office:lastBallot.lineNoCount', { date })
      : t('office:lastBallot.line', { date }),
    people: shown.map(({ person, partyLabel }) => ({
      person,
      party: partyWords(partyFactsOf(person, office.partisan, partyLabel), t),
    })),
    showAll:
      shown.length < people.length
        ? t('office:running.showAll', { count: formatNumber(people.length, ctx.locale) })
        : null,
    more:
      shown.length === people.length && peopleCount > people.length
        ? t('office:lastBallot.more', {
            count: peopleCount - people.length,
            number: formatNumber(peopleCount - people.length, ctx.locale),
          })
        : null,
  };
}
