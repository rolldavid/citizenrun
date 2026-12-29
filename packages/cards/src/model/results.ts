import { formatDate, resultPeople, seatsNotKnown, sentOrNull, soleRunOf } from '@citizenrun/shared';
import type { TFunction } from '@citizenrun/shared';
import type { CardContext } from '../feed.ts';
import { checkedDate } from '../text/source-line.ts';
import type { ResultsData } from './card-data.ts';
import { countText, percentText } from './figures.ts';
import { leadIssueId } from './office-text.ts';
import { posterFrame, publisherSourceLine } from './poster-parts.ts';
import type { PosterModel } from './poster-parts.ts';
import type { FactModel, SourceLines } from './region-models.ts';
import { titleAltSentence } from './run-against.ts';

// CARD-results: an office's newest result as a poster. The total of votes cast is never printed.

function statementOf(data: ResultsData, t: TFunction): string {
  const { office, result } = data;
  // With the number of seats not known, nobody is said to have won alone (D-1111).
  const sole = soleRunOf(result);
  if (sole === 'none_listed') {
    return t('cards:results.noneListed');
  }
  if (sole === 'nobody_else') {
    return seatsNotKnown(office) ? t('cards:results.uncontested') : t('cards:results.noOpponent');
  }
  if (result.marginVotes !== null && result.totalVotes !== 0) {
    return seatsNotKnown(office)
      ? t('cards:results.decidedBy', { count: result.marginVotes })
      : t('cards:results.wonBy', { count: result.marginVotes });
  }
  return t('cards:results.in');
}

function secondOf(data: ResultsData, t: TFunction): string | null {
  return data.result.certified ? null : t('cards:results.unofficial');
}

/** Turnout always takes the estimate word: it is computed from the adult population. */
function turnoutFact(data: ResultsData, t: TFunction, ctx: CardContext): FactModel {
  const label = t('cards:fact.turnout');
  if (sentOrNull(data.result.noVote) !== null) {
    return { kind: 'phrase', phrase: t('cards:results.noVoteHeld'), label, dateLine: null };
  }
  const pct = data.result.turnoutPct;
  if (pct === null) {
    return { kind: 'phrase', phrase: t('common:notKnownYet'), label, dateLine: null };
  }
  return {
    kind: 'figure',
    value: percentText(pct, t, ctx),
    aboutWord: t('common:about'),
    label,
    flag: false,
    dateLine: null,
  };
}

/** How many people the result names; a line of write-ins is nobody. Null where it names nobody. */
function candidatesOf(data: ResultsData): number | null {
  const { people } = resultPeople(data.result);
  return people.length === 0 ? null : people.length;
}

function candidatesFact(data: ResultsData, t: TFunction, ctx: CardContext): FactModel {
  const count = candidatesOf(data);
  if (count === null) {
    return {
      kind: 'phrase',
      phrase: t('common:notKnownYet'),
      label: t('cards:fact.candidates', { count: 2 }),
      dateLine: null,
    };
  }
  return {
    kind: 'figure',
    value: countText(count, ctx),
    aboutWord: null,
    label: t('cards:fact.candidates', { count }),
    flag: false,
    dateLine: null,
  };
}

/** Line 1 names the results' source and the date checked, and is left off with no date; line 2 says whether they are certified. */
function sourcesOf(data: ResultsData, t: TFunction, ctx: CardContext): SourceLines {
  const { result } = data;
  const status = result.certified ? t('cards:source.certified') : t('cards:source.unofficial');
  if (result.checkedAt === null) {
    return [status];
  }
  const date = checkedDate(result.checkedAt, ctx);
  const first =
    publisherSourceLine(result.sourceUrl, (publisher) =>
      t('cards:source.results', { publisher, date }),
    ) ?? t('cards:source.resultsBare', { date });
  return [first, status];
}

/** The model of the poster. */
export function buildResultsModel(data: ResultsData, t: TFunction, ctx: CardContext): PosterModel {
  const { office, result } = data;
  const frame = posterFrame(office, t);
  return {
    ...frame,
    kicker:
      leadIssueId(office) === null
        ? { issueId: null, label: t('cards:kicker.results') }
        : frame.kicker,
    statement: statementOf(data, t),
    second: secondOf(data, t),
    placeLine: t('cards:results.electionOn', {
      date: formatDate(result.electionDate, ctx.locale, 'medium'),
    }),
    facts: [turnoutFact(data, t, ctx), candidatesFact(data, t, ctx)],
    sources: sourcesOf(data, t, ctx),
  };
}

/** The alt text as sentences: the title, the statement, the second sentence, then turnout and candidates when known. */
export function altTextSentences(data: ResultsData, t: TFunction, ctx: CardContext): string[] {
  const { turnoutPct, noVote } = data.result;
  const count = candidatesOf(data);
  const second = secondOf(data, t);
  return [
    titleAltSentence(data.office, t),
    statementOf(data, t),
    ...(second === null ? [] : [second]),
    ...(sentOrNull(noVote) === null ? [] : [t('cards:alt.noVoteHeld')]),
    ...(turnoutPct === null
      ? []
      : [t('cards:alt.turnout_about', { pct: countText(turnoutPct, ctx) })]),
    ...(count === null ? [] : [t('cards:alt.candidates', { count })]),
  ];
}

/** The alt text of the poster: its sentences, one space apart. */
export function altText(data: ResultsData, t: TFunction, ctx: CardContext): string {
  return altTextSentences(data, t, ctx).join(' ');
}
