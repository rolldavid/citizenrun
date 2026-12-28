// The landing page's sentence about its featured office. The server writes it into the page and the
// app draws it again when it takes the page over, so both read it from here.
import { assertNever } from '../errors.ts';
import { formatWholeMoney } from '../i18n/format/money.ts';
import { formatNumber } from '../i18n/format/number.ts';
import type { TFunction } from '../i18n/format/t-function.ts';
import { impactLevel } from '../scoring/impact-level.ts';
import type { OfficeSummary } from '../schemas/civic.ts';
import { isAbout } from '../text/about.ts';

/** A piece of a sentence: plain, or marked by a tag of its translation. */
export type SentenceRun = { text: string; tag: string | null };

const TAGGED = /<(\w+)>(.*?)<\/\1>/g;

/** The pieces of a translated sentence, in order. A tag never stands inside another. */
export function sentenceRuns(sentence: string): SentenceRun[] {
  const runs: SentenceRun[] = [];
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
  const money = formatWholeMoney(cents, locale);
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

/** An issue's short name in the reader's language; null for an id the caller does not know. */
export type IssueNamer = (issueId: string, t: TFunction) => string | null;

/** Issues whose name is a proper one and keeps its capital in a sentence. */
const NAMED_ISSUES: ReadonlySet<string> = new Set(['medicare-for-all']);

/** A label as it is written inside a sentence: its first letter small. */
function inSentence(label: string): string {
  return label.charAt(0).toLowerCase() + label.slice(1);
}

/**
 * The level of the office's score on its main issue. The summary's score is about that issue only
 * where it says so; any other score is about several and is not said of one.
 */
function mainImpactLevel(office: OfficeSummary): ReturnType<typeof impactLevel> {
  const { headlineIssueId, impactIssueId } = office;
  return headlineIssueId === null || impactIssueId !== headlineIssueId
    ? null
    : impactLevel(office.impact);
}

/** How much the office decides on its main issue. */
function impactOf(
  office: OfficeSummary,
  t: TFunction,
  issueName: IssueNamer,
): { impact: string; issue: string } | null {
  const { headlineIssueId } = office;
  const level = mainImpactLevel(office);
  if (headlineIssueId === null) return null;
  const issue = issueName(headlineIssueId, t);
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

/** The place of an office: the jurisdiction's name for a state, else "Name, ST". */
function placeOf({ jurisdiction, state }: OfficeSummary, t: TFunction): string {
  return jurisdiction.kind === 'state'
    ? jurisdiction.name
    : t('cards:place.inState', { place: jurisdiction.name, state });
}

/** True when the pay and the filing deadline each name a page they were read from. */
function hasSources({ fieldMeta }: OfficeSummary): boolean {
  const pay = fieldMeta.payAnnualCents ?? fieldMeta.payAmountCents;
  return [pay, fieldMeta.filingDeadline].every(
    (proof) => proof !== undefined && proof.confidence !== 'low' && proof.sourceUrl !== null,
  );
}

/** The hero's sentence about the office on its card, and the line that names it. */
export type LandingPromise = {
  sentence: readonly SentenceRun[];
  /** Null where the sentence is about no office. A run with a tag leads to `sourcesPath`. */
  source: readonly SentenceRun[] | null;
  /** The office's page, whose first section links the sources of its pay and its deadline. */
  sourcesPath: `/${string}` | null;
};

/**
 * What the featured office pays, asks and decides, from its own figures. A part that is not known is
 * left out with its clause. With no pay on record the sentence says what the product shows instead.
 */
export function landingPromise(
  office: OfficeSummary | null,
  t: TFunction,
  locale: string,
  issueName: IssueNamer,
): LandingPromise {
  const pay = office === null ? null : payOf(office, t, locale);
  if (office === null || pay === null) {
    return {
      sentence: sentenceRuns(t('feed:landing.promisePlain')),
      source: null,
      sourcesPath: null,
    };
  }
  const impact = impactOf(office, t, issueName);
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
  const about = t('feed:landing.promiseSource', {
    office: office.title,
    place: placeOf(office, t),
  });
  const linked = hasSources(office);
  return {
    sentence: sentenceRuns(votes === null ? first : `${first} ${votes}`),
    source: sentenceRuns(linked ? `${about} ${t('feed:landing.promiseSources')}` : about),
    sourcesPath: linked ? `/office/${office.slug}` : null,
  };
}

/** How many of the sentence's parts beside the pay the office fills. */
function knownParts(office: OfficeSummary): number {
  return [
    office.hoursPerWeek !== null,
    mainImpactLevel(office) !== null,
    office.votesToWin !== null,
  ].filter(Boolean).length;
}

/**
 * The offices with the featured one first: the one whose sentence is the most completely known, the
 * earliest of equals. The others keep their order.
 */
export function featuredFirst(offices: readonly OfficeSummary[]): OfficeSummary[] {
  const [first, ...rest] = offices;
  if (first === undefined) return [];
  const featured = rest.reduce(
    (best, next) => (knownParts(next) > knownParts(best) ? next : best),
    first,
  );
  return [featured, ...offices.filter((office) => office !== featured)];
}
