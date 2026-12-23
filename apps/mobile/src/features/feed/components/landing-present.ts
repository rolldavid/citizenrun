import {
  buildOfficeThumb,
  buildRunAgainstModel,
  buildStatementThumb,
  newFilingAltText,
  runAgainstAltText,
} from '@citizenrun/cards';
import type { CanvasPage, CardContext } from '@citizenrun/cards';
import {
  assertNever,
  filingWindowState,
  formatMoney,
  formatNumber,
  impactLevel,
  isAbout,
} from '@citizenrun/shared';
import type { OfficeSummary, TFunction } from '@citizenrun/shared';

import { issueShortName } from '@/ui/present/issue-short-name';
import { officeRowClosing, officeRowPlace } from '@/ui/present/office-row-parts';

import type { LandingCandidate } from '../view-models/landing.types';

const LEVEL_LABEL_KEY: Readonly<Record<OfficeSummary['level'], string>> = {
  local: 'cards:kicker.levelLocal',
  county: 'cards:kicker.levelCounty',
  state: 'cards:kicker.levelState',
  federal: 'cards:kicker.levelFederal',
  special: 'cards:kicker.levelSpecial',
};

/** A piece of a sentence: plain, or marked by a tag of its translation. */
export type Run = { text: string; tag: string | null };

const TAGGED = /<(\w+)>(.*?)<\/\1>/g;

/** The pieces of a translated sentence, in order. A tag never stands inside another. */
export function runsOf(sentence: string): Run[] {
  const runs: Run[] = [];
  let from = 0;
  for (const match of sentence.matchAll(TAGGED)) {
    const [whole, tag, text] = match;
    if (match.index > from) runs.push({ text: sentence.slice(from, match.index), tag: null });
    if (tag !== undefined && text !== undefined) runs.push({ text, tag });
    from = match.index + whole.length;
  }
  if (from < sentence.length) runs.push({ text: sentence.slice(from), tag: null });
  return runs;
}

/** The pay of an office with the words of its period; null where it is not known or the office is unpaid. */
function payOf(
  office: OfficeSummary,
  t: TFunction,
  locale: string,
): { pay: string; period: string } | null {
  if (office.payKind === 'none') return null;
  const { fieldMeta } = office;
  const yearly = office.payAnnualCents;
  const cents = yearly ?? (office.payPeriod === null ? null : office.payAmountCents);
  if (cents === null) return null;
  const proof = (yearly === null ? fieldMeta.payAmountCents : fieldMeta.payAnnualCents) ?? null;
  const money = formatMoney(cents, locale);
  const pay = isAbout(cents, proof, null) ? [t('common:about'), money].join(' ') : money;
  const period = yearly === null ? office.payPeriod : 'year';
  switch (period) {
    case 'year':
    case null:
      return { pay, period: t('cards:run.captionYear') };
    case 'month':
      return { pay, period: t('cards:run.captionMonth') };
    case 'meeting':
      return { pay, period: t('cards:run.captionMeeting') };
    case 'day':
      return { pay, period: t('cards:run.captionDay') };
    default:
      return assertNever(period);
  }
}

/** Issues whose name is a proper one and keeps its capital in a sentence. */
const NAMED_ISSUES: ReadonlySet<string> = new Set(['medicare-for-all']);

/** A label as it is written inside a sentence: its first letter small. */
function inSentence(label: string): string {
  return label.charAt(0).toLowerCase() + label.slice(1);
}

/**
 * How much the office decides on its main issue. The summary's score is about that issue only
 * where it says so; any other score is about several and is not said of one.
 */
function impactOf(office: OfficeSummary, t: TFunction): { impact: string; issue: string } | null {
  const { headlineIssueId, impactIssueId } = office;
  if (headlineIssueId === null || impactIssueId !== headlineIssueId) return null;
  const level = impactLevel(office.impact);
  const issue = issueShortName(headlineIssueId, t);
  if (level === null || issue === null) return null;
  const words = {
    high: 'common:impact.high',
    medium: 'common:impact.medium',
    low: 'common:impact.low',
  };
  return {
    impact: inSentence(t(words[level])),
    issue: NAMED_ISSUES.has(headlineIssueId) ? issue : inSentence(issue),
  };
}

/** The hero's sentence about the office on its card, and the line that names it. */
export type Promise = {
  sentence: readonly Run[];
  /** Null where the sentence is about no office. */
  source: string | null;
};

/**
 * What the featured office pays, asks and decides, from its own figures. A part that is not known is
 * left out with its clause. With no pay on record the sentence says what the product shows instead.
 */
export function presentPromise(
  office: OfficeSummary | null,
  t: TFunction,
  locale: string,
): Promise {
  const pay = office === null ? null : payOf(office, t, locale);
  if (office === null || pay === null) {
    return { sentence: runsOf(t('feed:landing.promisePlain')), source: null };
  }
  const impact = impactOf(office, t);
  const count = office.hoursPerWeek;
  // One literal call per key, so the catalog check can read every one.
  const first =
    count !== null && impact !== null
      ? t('feed:landing.promiseFull', { ...pay, ...impact, count })
      : count !== null
        ? t('feed:landing.promisePayHours', { ...pay, count })
        : impact !== null
          ? t('feed:landing.promisePayImpact', { ...pay, ...impact })
          : t('feed:landing.promisePay', pay);
  const votes =
    office.votesToWin === null
      ? null
      : t('feed:landing.promiseVotes', { votes: formatNumber(office.votesToWin, locale) });
  return {
    sentence: runsOf(votes === null ? first : `${first} ${votes}`),
    source: t('feed:landing.promiseSource', {
      office: office.title,
      place: officeRowPlace(office, t),
    }),
  };
}

/** The card's own first line: the days left to file, or where filing stands. */
function filingLine(office: OfficeSummary, t: TFunction, ctx: CardContext): string {
  const { filingDeadline, filingStatus } = office;
  if (filingDeadline !== null && filingStatus !== 'closed' && filingStatus !== 'no_election') {
    const window = filingWindowState(
      {
        opensOn: null,
        closesOn: filingDeadline.date,
        closesTime: filingDeadline.time,
        zone: filingDeadline.timezone,
      },
      ctx.now,
    );
    if (window.state === 'open') {
      return window.daysLeft === 0
        ? t('cards:deadline.closesToday')
        : t('cards:deadline.closesIn', { count: window.daysLeft });
    }
  }
  return officeRowClosing(office, t, ctx).text;
}

/** A visitor's card names no person, so it draws no photo. */
function noPhoto(): null {
  return null;
}

/** The featured office as the feed draws it: its two header lines and its canvas, with no sticker. */
export function presentLandingCard(
  office: OfficeSummary,
  t: TFunction,
  ctx: CardContext,
): { page: CanvasPage; line: string; place: string } {
  const data = { office, featuredPerson: null, lastResult: null };
  return {
    page: {
      key: office.id,
      officeId: office.id,
      template: 'run_against',
      model: buildRunAgainstModel(data, t, ctx, { stickerAllowed: false, photoHrefFor: noPhoto }),
      alt: runAgainstAltText(data, t, ctx),
    },
    line: filingLine(office, t, ctx),
    place: [t(LEVEL_LABEL_KEY[office.level]), officeRowPlace(office, t)].join(
      t('office:winPath.line.separator'),
    ),
  };
}

/** An office as a 4:5 tile: its thumbnail and the words that name the link. */
export function presentOfficeTile(
  office: OfficeSummary,
  t: TFunction,
  ctx: CardContext,
): { model: ReturnType<typeof buildOfficeThumb>; alt: string } {
  const data = { office, featuredPerson: null, lastResult: null };
  return { model: buildOfficeThumb(data, t, ctx), alt: runAgainstAltText(data, t, ctx) };
}

/** A filing as a 4:5 tile: its statement and the words that name the link. */
export function presentFilingTile(
  item: Pick<LandingCandidate, 'candidacy' | 'office'>,
  t: TFunction,
  ctx: CardContext,
): { model: ReturnType<typeof buildStatementThumb>; alt: string } {
  const { candidacy, office } = item;
  return {
    model: buildStatementThumb({ office, candidacy }, t, ctx),
    // The alt text reads no count of filings.
    alt: newFilingAltText({ office, candidacy, filedCount: null }, t, ctx),
  };
}
