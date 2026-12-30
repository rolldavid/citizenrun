import { assertNever, filingDay, formatDate, statusDay } from '@citizenrun/shared';
import type { CandidacyView, TFunction } from '@citizenrun/shared';
import { illustrationFor } from '../art/illustration.ts';
import type { CardContext } from '../feed.ts';
import { foldForCanvas } from '../text/fold.ts';
import { checkedDate } from '../text/source-line.ts';
import type { NewFilingData } from './card-data.ts';
import { countFact, kindKicker } from './headline-parts.ts';
import type { HeadlineModel } from './headline-parts.ts';
import { daysToFileFact } from './office-facts.ts';
import { officeTitleText, placeAltText } from './office-text.ts';
import { publisherSourceLine } from './poster-parts.ts';
import type { FactModel, SourceLines } from './region-models.ts';
import { deadlineAltSentence } from './run-against.ts';

// CARD-new-filing: someone filed for an office. A person on a canvas is a name, a status and a date,
// each from the filing itself; nothing else is said about them (D-356).

/**
 * The tag beside the name, by the candidacy's status; null for a status that is no filing: a
 * committee alone, a withdrawal or a disqualification.
 */
export function filingTag(status: CandidacyView['status'], t: TFunction): string | null {
  switch (status) {
    case 'filed':
      return t('cards:filing.tagFiled');
    case 'qualified':
      return t('cards:filing.tagQualified');
    case 'on_ballot':
      return t('cards:filing.tagOnBallot');
    case 'advanced':
      return t('cards:filing.tagAdvanced');
    case 'won':
      return t('cards:filing.tagWon');
    case 'lost':
      return t('cards:filing.tagLost');
    case 'committee_registered':
    case 'withdrawn':
    case 'disqualified':
      return null;
    default:
      return assertNever(status);
  }
}

/** How many filings for the election are on file, or the unknown phrase over the same label. */
function filedSoFarFact(filedCount: number | null, t: TFunction, ctx: CardContext): FactModel {
  const label = t('cards:fact.filedSoFar', { count: filedCount ?? 2 });
  return filedCount === null
    ? { kind: 'phrase', phrase: t('common:notKnownYet'), label, dateLine: null }
    : countFact(filedCount, label, t, ctx);
}

/**
 * Line 1 names the filing's source with the day the candidacy came to its status, else the day it
 * was filed; where no source states either, the source alone. Line 2 is the caution line (D-515).
 */
function sourcesOf(candidacy: CandidacyView, t: TFunction, ctx: CardContext): SourceLines {
  const caution = t('common:confirmBeforeFiling');
  const on = statusDay(candidacy) ?? filingDay(candidacy);
  if (on === null) {
    const bare =
      publisherSourceLine(candidacy.sourceUrl, (publisher) =>
        t('cards:source.filingsNoDay', { publisher }),
      ) ?? t('cards:source.filingsBareNoDay');
    return [bare, caution];
  }
  const date = checkedDate(on, ctx);
  const first =
    publisherSourceLine(candidacy.sourceUrl, (publisher) =>
      t('cards:source.filings', { publisher, date }),
    ) ?? t('cards:source.filingsBare', { date });
  return [first, caution];
}

/**
 * The model of the canvas. Null for a candidacy that is no filing (a committee alone, a
 * withdrawal, a disqualification). Pure: the day count comes from `ctx.now`.
 */
export function buildNewFilingModel(
  data: NewFilingData,
  t: TFunction,
  ctx: CardContext,
): HeadlineModel | null {
  const { office, candidacy, filedCount } = data;
  const tag = filingTag(candidacy.status, t);
  if (tag === null) {
    return null;
  }
  const name = foldForCanvas(candidacy.person.name, 'medium');
  // It stands beside the tag, so it is the day of what the tag says.
  const day = statusDay(candidacy);
  return {
    kicker: kindKicker(office, t('cards:kicker.newFiling')),
    top: {
      kind: 'statement',
      text: t('cards:filing.statement', { office: officeTitleText(office, t) }),
      steps: 'headlineFiling',
    },
    middle: {
      kind: 'person',
      name: name === '' ? null : name,
      tag,
      date: day === null ? null : formatDate(day, ctx.locale, 'short'),
      illustrationId: illustrationFor(office.officeTypeId),
    },
    bottom: {
      kind: 'facts',
      facts: [filedSoFarFact(filedCount, t, ctx), daysToFileFact(office, t, ctx)],
      sources: sourcesOf(candidacy, t, ctx),
    },
  };
}

/** The sentence about the person: a filing of a filing alone, and of any other status that status. */
function personSentence(
  { office, candidacy }: NewFilingData,
  t: TFunction,
  ctx: CardContext,
): string {
  const said = {
    name: candidacy.person.name,
    office: office.title,
    place: placeAltText(office, t),
  };
  const dated = (day: string): typeof said & { date: string } => ({
    ...said,
    date: formatDate(day, ctx.locale, 'long'),
  });
  switch (candidacy.status) {
    case 'committee_registered': {
      const day = statusDay(candidacy);
      return day === null
        ? t('cards:alt.committeeNoDate', said)
        : t('cards:alt.committee', dated(day));
    }
    case 'withdrawn':
      return t('cards:alt.withdrawn', said);
    case 'disqualified':
      return t('cards:alt.disqualified', said);
    case 'filed':
    case 'qualified':
    case 'on_ballot':
    case 'advanced':
    case 'won':
    case 'lost': {
      const day = filingDay(candidacy);
      return day === null ? t('cards:alt.filedNoDate', said) : t('cards:alt.filed', dated(day));
    }
    default:
      return assertNever(candidacy.status);
  }
}

/**
 * The alt text as sentences: who filed for which office and when, or what else their candidacy is, with
 * the name and the title as written, then the filing deadline.
 */
export function altTextSentences(data: NewFilingData, t: TFunction, ctx: CardContext): string[] {
  return [personSentence(data, t, ctx), deadlineAltSentence(data.office, t, ctx)];
}

/** The alt text of the canvas: its sentences, one space apart. */
export function altText(data: NewFilingData, t: TFunction, ctx: CardContext): string {
  return altTextSentences(data, t, ctx).join(' ');
}

// The package's entry exports it under this name, which an app build looks up in this module.
export { altText as newFilingAltText };
