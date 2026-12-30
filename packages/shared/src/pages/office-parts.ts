// The parts of an office's page behind their section links, and whether each is there (D-1175): the
// server writes their closed heads from the same words the app opens them with.
import { assertNever } from '../errors.ts';
import { formatMoney } from '../i18n/format/money.ts';
import { formatNumber } from '../i18n/format/number.ts';
import type { TFunction } from '../i18n/format/t-function.ts';
import { comingVoteDay, comingVoteKind, comingVoteLine } from '../office/coming-votes.ts';
import { parseSafeUrl, SOURCE_URL_MAX } from '../policy/links.ts';
import type { ContactPointView, FieldMeta, OfficeDetail, ResultView } from '../schemas/index.ts';
import { isAbout } from '../text/about.ts';
import { leanLabel } from '../text/lean-label.ts';
import { officeHoursLines } from '../text/office-hours.ts';
import { partyLabel } from '../text/party-label.ts';
import { capitalized, firstSentence } from '../text/sentence.ts';
import { sentOrNull } from '../text/sent-or-null.ts';
import { winPathSentences } from '../text/win-path.ts';
import { contactLinkLabel } from '../web/contact-place.ts';
import { officeDepthOf } from './depth.ts';
import type { OfficeDepth } from './depth.types.ts';
import { toDisplayValue } from './display-value.ts';
import type { DisplayValue } from './display-value.ts';
import { officeComingVotes } from './filing-words.ts';
import { agreed, compactMoney, factOf, payMaxOf, payOf, words } from './office-about.ts';
import type { Fact, PayPeriod } from './office-about.ts';
import { OFFICE_TEST_IDS } from './office-test-ids.ts';
import { sourceDomain } from './source-domain.ts';
import { formatList } from './words.ts';
import type { PageCtx } from './words.ts';

/** The parts behind the section links of the page. */
export type OfficeDetailId =
  | 'votes'
  | 'electoral'
  | 'win'
  | 'results'
  | 'pay'
  | 'controls'
  | 'board'
  | 'lean'
  | 'past'
  | 'where'
  | 'contact';

export type VoteRow = { key: string; kind: string; day: string };

/**
 * Every vote on the office still to come, where there is more than the one the page's top can say:
 * with a primary next, the day of the general election. `line` is the first later vote that is sure
 * to be held. Null where one vote or none is to come.
 */
export function presentVotes(
  office: OfficeDetail,
  t: TFunction,
  ctx: PageCtx,
): { line: string; rows: VoteRow[] } | null {
  if (sentOrNull(office.endedOn) !== null || office.retiredAt !== null) {
    return null;
  }
  const votes = officeComingVotes(office, ctx.now);
  const [, ...later] = votes;
  const next = later.find((vote) => !vote.ifNeeded) ?? later[0];
  return next === undefined
    ? null
    : {
        line: comingVoteLine(next, t, ctx.locale, 'medium'),
        rows: votes.map((vote) => ({
          key: `${vote.election.electionDate}-${vote.election.kind}`,
          kind: comingVoteKind(vote, t),
          day: comingVoteDay(vote, t, ctx.locale, 'weekday'),
        })),
      };
}

const BUDGET_COMPACT_FROM_CENTS = 100_000_000;

/** From the least sure to the surest. */
const CONFIDENCE_ORDER: Readonly<Record<FieldMeta['confidence'], number>> = {
  low: 0,
  medium: 1,
  high: 2,
};

/** The name of a field, by its camelCase name; a name this build does not know is shown as sent. */
export function fieldLabel(field: string, t: TFunction): string {
  // One literal call per field, so the catalog check can read every key.
  switch (field) {
    case 'termYears':
      return t('office:field.termYears');
    case 'termLimitTerms':
      return t('office:field.termLimitTerms');
    case 'payChangeNote':
      return t('office:field.payChangeNote');
    case 'benefits':
      return t('office:field.benefits');
    case 'hoursPerWeek':
      return t('office:field.hoursPerWeek');
    case 'fitsDayJob':
      return t('office:field.fitsDayJob');
    case 'termPayCents':
      return t('office:field.termPayCents');
    case 'effectiveHourlyCents':
      return t('office:field.effectiveHourlyCents');
    case 'payMaxCents':
      return t('office:field.payMaxCents');
    default:
      return field;
  }
}

/** The least sure of the proofs a derived value stands on; null when it stands on none. */
function weakest(...proofs: readonly (FieldMeta | null | undefined)[]): FieldMeta | null {
  let least: FieldMeta | null = null;
  for (const proof of proofs) {
    if (proof === null || proof === undefined) {
      continue;
    }
    if (least === null || CONFIDENCE_ORDER[proof.confidence] < CONFIDENCE_ORDER[least.confidence]) {
      least = proof;
    }
  }
  return least;
}

/** The first sentence of a text a source wrote, from a capital; null where there is none. */
function firstWords(text: string | null): DisplayValue {
  return words(text === null ? null : firstSentence(capitalized(text)));
}

/** Whether a fact has a value to draw. */
export function isKnown(row: Fact): boolean {
  return row.value.text !== null;
}

type FitsDayJob = NonNullable<OfficeDetail['fitsDayJob']>;

type MeetingTime = NonNullable<OfficeDetail['meetingTimes']>[number];

type Benefit = NonNullable<OfficeDetail['benefits']>[number];

/** The budget figure: whole below $1,000,000, compact from there. */
export function formatBudgetFigure(cents: number, t: TFunction, ctx: PageCtx): string {
  return cents < BUDGET_COMPACT_FROM_CENTS
    ? formatMoney(cents, ctx.locale)
    : compactMoney(cents, t, ctx);
}

/** A sum with the period it is paid by: "$60,000 a year"; the sum alone where no period is known. */
export function amountWithPeriod(
  cents: number,
  period: PayPeriod | null,
  t: TFunction,
  ctx: PageCtx,
): string {
  const amount = formatMoney(cents, ctx.locale);
  switch (period) {
    case 'year':
      return t('office:pay.amountYear', { amount });
    case 'month':
      return t('office:pay.amountMonth', { amount });
    case 'meeting':
      return t('office:pay.amountMeeting', { amount });
    case 'day':
      return t('office:pay.amountDay', { amount });
    case null:
      return amount;
    default:
      return assertNever(period);
  }
}

function benefitWord(benefit: Benefit, t: TFunction): string {
  switch (benefit) {
    case 'health':
      return t('office:benefit.health');
    case 'retirement':
      return t('office:benefit.retirement');
    case 'other':
      return t('office:benefit.other');
    default:
      return assertNever(benefit);
  }
}

function meetingWord(time: MeetingTime, t: TFunction): string {
  switch (time) {
    case 'daytime':
      return t('office:pay.meeting.daytime');
    case 'evenings':
      return t('office:pay.meeting.evenings');
    case 'weekends':
      return t('office:pay.meeting.weekends');
    default:
      return assertNever(time);
  }
}

/** The same part of the day, as the first word of a value. */
function meetingWordFirst(time: MeetingTime, t: TFunction): string {
  switch (time) {
    case 'daytime':
      return t('office:pay.meetsFirst.daytime');
    case 'evenings':
      return t('office:pay.meetsFirst.evenings');
    case 'weekends':
      return t('office:pay.meetsFirst.weekends');
    default:
      return assertNever(time);
  }
}

/** When the office meets, as one value: "In the evenings and on weekends". */
function meetsText(times: readonly MeetingTime[], t: TFunction): string {
  return formatList(
    times.map((time, index) => (index === 0 ? meetingWordFirst(time, t) : meetingWord(time, t))),
    t,
  );
}

/**
 * Whether the office fits around a job, as one word. When it meets is a fact of its own, on the
 * tile beside this one, so it is said once.
 */
function fitsText(fits: FitsDayJob, t: TFunction): string {
  switch (fits) {
    case 'yes':
      return t('office:pay.fits.yes');
    case 'likely':
      return t('office:pay.fits.likely');
    case 'no':
      return t('office:pay.fits.no');
    default:
      return assertNever(fits);
  }
}

function benefitsText(benefits: readonly Benefit[] | null, t: TFunction): string | null {
  if (benefits === null) {
    return null;
  }
  return benefits.length === 0
    ? t('office:pay.noBenefits')
    : formatList(
        benefits.map((benefit) => benefitWord(benefit, t)),
        t,
      );
}

/**
 * Pay and time in detail: what the page's top does not say. The most the pay can rise to, the hours,
 * the benefits, when it meets, and what follows from them. A fact nobody knows, and one whose sources
 * do not agree, is not drawn.
 */
export function presentPay(
  office: OfficeDetail,
  t: TFunction,
  ctx: PageCtx,
  depth: OfficeDepth = officeDepthOf(office),
): Fact[] {
  const meta = office.fieldMeta;
  const pay = payOf(office);
  const max = payMaxOf(depth);
  const unpaid = office.payKind === 'none';
  const rows: Fact[] = [];
  /** `from`: the fields the value stands on; it is drawn where the sources of each agree. */
  const add = (
    field: string,
    value: DisplayValue,
    from: readonly string[],
    label?: string,
  ): void => {
    if (value.text !== null && from.every((each) => agreed(depth.proofs[each]))) {
      rows.push(factOf(field, label ?? fieldLabel(field, t), value));
    }
  };
  if (!unpaid && pay.cents !== null && max !== null) {
    add(
      'payMaxCents',
      {
        text: amountWithPeriod(max.cents, max.period, t, ctx),
        about: isAbout(max.cents, max.proof?.meta ?? null, null),
      },
      ['payMaxCents'],
      t('office:pay.max'),
    );
  }
  if (office.fullTime === true) {
    add('hoursPerWeek', words(t('office:pay.fullTime')), ['fullTime']);
  } else {
    add(
      'hoursPerWeek',
      toDisplayValue({ value: office.hoursPerWeek, meta: meta.hoursPerWeek ?? null }, (count) =>
        t('office:pay.hoursValue', { count }),
      ),
      ['hoursPerWeek'],
    );
  }
  add('benefits', words(benefitsText(office.benefits, t)), ['benefits']);
  add('fitsDayJob', words(office.fitsDayJob === null ? null : fitsText(office.fitsDayJob, t)), [
    'hoursPerWeek',
    'meetingTimes',
  ]);
  const meetings = depth.meetings.value;
  if (meetings !== null && meetings.length > 0) {
    add('meetingTimes', words(meetsText(meetings, t)), ['meetingTimes'], t('office:pay.meets'));
  }
  add(
    'termPayCents',
    toDisplayValue(
      // An unpaid office pays nothing over a term either: that is said once.
      { value: unpaid ? null : office.termPayCents, meta: weakest(pay.proof, meta.termYears) },
      (cents) => formatMoney(cents, ctx.locale),
    ),
    [pay.field, 'termYears'],
  );
  add('payChangeNote', firstWords(office.payChangeNote), ['payChangeNote']);
  add(
    'termLimitTerms',
    toDisplayValue({ value: office.termLimitTerms, meta: meta.termLimitTerms ?? null }, (count) =>
      t('office:pay.termLimitValue', { count }),
    ),
    ['termLimitTerms'],
  );
  return rows;
}

export type PowerRow = {
  key: string;
  title: string;
  /** How far the office decides it, in a word; null for one this build does not know. */
  share: string | null;
  description: string;
  testID: string;
};

/** How far the office decides a thing: a fact about the job. */
function shareText(
  relevance: OfficeDetail['powers'][number]['relevance'],
  t: TFunction,
): string | null {
  switch (relevance) {
    case 3:
      return t('office:relevance.decides');
    case 2:
      return t('office:relevance.shares');
    case 1:
      return t('office:relevance.indirect');
    default:
      return null;
  }
}

/** What the office decides, each thing by its name, how far it decides it, and what it means. */
export function presentControls(office: OfficeDetail, t: TFunction): PowerRow[] {
  return office.powers.map((power) => ({
    key: power.powerId,
    title: power.name,
    share: shareText(power.relevance, t),
    description: power.description,
    testID: `${OFFICE_TEST_IDS.power}-${power.powerId}`,
  }));
}

export type BudgetProps = { label: string; value: DisplayValue; testID: string };

type BudgetBasis = OfficeDepth['budget']['basis'];

/** The figure's label: the budget, or total spending where the figure is a survey's total. */
function budgetLabel(year: number | null, basis: BudgetBasis, t: TFunction): string {
  // A year is a name, not a count: it is printed as written.
  if (basis === null) {
    return year === null
      ? t('office:budget.labelNoYear')
      : t('office:budget.label', { year: String(year) });
  }
  return year === null
    ? t('office:budget.labelBasisNoYear')
    : t('office:budget.labelBasis', { year: String(year) });
}

/** The budget with the year it is of; null where nobody knows it, or its sources do not agree. */
export function presentBudget(
  office: OfficeDetail,
  t: TFunction,
  ctx: PageCtx,
  depth: OfficeDepth = officeDepthOf(office),
): BudgetProps | null {
  const { budget } = office;
  const value = toDisplayValue({ value: budget.cents, meta: budget.meta }, (cents) =>
    formatBudgetFigure(cents, t, ctx),
  );
  return value.text === null || !agreed(depth.budget.cents.proof)
    ? null
    : {
        label: budgetLabel(depth.budget.year, depth.budget.basis, t),
        value,
        testID: `${OFFICE_TEST_IDS.field}-budget`,
      };
}

/** One official page of the governing body: its words. */
export type OfficialLink = {
  key: 'bodyPage' | 'contact';
  label: string;
  href: string;
  testID: string;
};

/**
 * The official pages of the office's governing body (D-1110): its own page, then its contact page
 * under words that name the government, never the person who holds the office. The API sends no
 * contact page for a judge or a prosecutor. [] where it sends neither.
 * Where the page has the contact block (D-1125), that block holds the contact page.
 */
export function presentOfficialLinks(
  office: OfficeDetail,
  t: TFunction,
  hasContactBlock = false,
): OfficialLink[] {
  const links: OfficialLink[] = [];
  const add = (key: OfficialLink['key'], href: string | null, label: string): void => {
    if (href !== null && sourceDomain(href) !== null) {
      links.push({
        key,
        label,
        href,
        testID: `${OFFICE_TEST_IDS.officialLink}-${key}`,
      });
    }
  };
  add('bodyPage', sentOrNull(office.bodyPageUrl), t('office:links.bodyPage'));
  add(
    'contact',
    hasContactBlock ? null : sentOrNull(office.contactUrl),
    contactLinkLabel(office.jurisdiction, t),
  );
  return links;
}

/** What is known of the board's seats, its majority and its split by party; null for an office that is no board. */
export function presentBoard(
  office: OfficeDetail,
  t: TFunction,
  depth: OfficeDepth = officeDepthOf(office),
): Fact[] | null {
  const board = office.boardControl;
  if (board === null) {
    return null;
  }
  const idOf = (part: string): string => `${OFFICE_TEST_IDS.field}-${part}`;
  const { bodySize } = board;
  const seatsUpLabel = t('office:board.seatsUpLabel');
  const seatsUp = toDisplayValue(
    { value: board.seatsUpNext, meta: office.fieldMeta.seatsUpNext ?? null },
    (up) =>
      bodySize === null
        ? t('office:board.seatsUpNoSize', { up })
        : t('office:board.seatsUp', { up, size: bodySize }),
  );
  const rows: Fact[] = [
    {
      key: 'seatsUpNext',
      label: seatsUpLabel,
      value: seatsUp,
      testID: idOf('seatsUpNext'),
    },
    {
      key: 'majority',
      label: t('office:board.majorityLabel'),
      value: words(
        board.majority === null ? null : t('office:board.majority', { count: board.majority }),
      ),
      testID: idOf('majority'),
    },
  ];
  for (const { party, count } of board.partySplit ?? []) {
    rows.push({
      key: `party-${party ?? 'none'}`,
      label: party === null ? t('office:board.noParty') : partyLabel(party, t),
      value: words(t('office:board.members', { count })),
      testID: idOf(`party-${party ?? 'none'}`),
    });
  }
  return rows.filter(
    (row) => isKnown(row) && (row.key !== 'seatsUpNext' || agreed(depth.proofs['seatsUpNext'])),
  );
}

/** "2024 general": the year of the election and what kind it was. */
export function resultYear(result: ResultView, t: TFunction): string {
  const year = result.electionDate.slice(0, 4);
  switch (result.kind) {
    case 'primary':
      return t('office:results.yearPrimary', { year });
    case 'primary_runoff':
      return t('office:results.yearPrimaryRunoff', { year });
    case 'general':
      return t('office:results.yearGeneral', { year });
    case 'general_runoff':
      return t('office:results.yearGeneralRunoff', { year });
    case 'special':
      return t('office:results.yearSpecial', { year });
    case 'retention':
      return t('office:results.yearRetention', { year });
    default:
      return assertNever(result.kind);
  }
}

/** The names of who won, as the result was sent: a name is data and is never translated. */
export function winnerNames(result: ResultView, t: TFunction): string | null {
  const winners = (result.candidates ?? []).filter((candidate) => candidate.winner);
  return winners.length === 0
    ? null
    : formatList(
        winners.map((candidate) => candidate.name),
        t,
      );
}

/** The newest past result in one line: "2024 general: Dana Cole"; null where it names no winner. */
export function presentNewestResult(office: OfficeDetail, t: TFunction): string | null {
  const [newest] = office.results;
  const name = newest === undefined || newest.kind === 'retention' ? null : winnerNames(newest, t);
  return newest === undefined || name === null
    ? null
    : t('common:ui.factRow.label', { label: resultYear(newest, t), value: name });
}

export type PresentedWin = {
  /** "About 2,100 votes to win", read before the part is opened; null where the number is not known. */
  line: string | null;
  /** A sentence each. */
  sentences: string[];
};

/** What it takes to win; null for an office of which nothing of it is known. */
export function presentWin(
  office: OfficeDetail,
  t: TFunction,
  locale: string,
): PresentedWin | null {
  const { result, votes } = winPathSentences(office.winPath, office, t, locale);
  const count = office.votesToWin === null ? null : formatNumber(office.votesToWin, locale);
  // The number stands on the page wherever the office has one, with or without the sentences.
  const part = office.winPath.votes;
  const said =
    count === null || (part.status === 'known' && part.votesToWin !== null)
      ? votes
      : [t('office:winPath.votes.about', { votes: count }), ...votes];
  const sentences = [...result, ...said];
  return sentences.length === 0
    ? null
    : {
        line:
          count === null
            ? null
            : office.votesEstimated === true
              ? t('office:winPath.line.votesAbout', { votes: count })
              : t('office:winPath.line.votes', { votes: count }),
        sentences,
      };
}

/** The electoral votes that win the office, of how many, as one sentence. */
export function electoralSaid(
  electoral: Pick<NonNullable<OfficeDepth['electoral']>, 'votesToWin' | 'total'>,
  t: TFunction,
  ctx: PageCtx,
): string {
  return t('office:electoral.a11y', {
    count: formatNumber(electoral.votesToWin, ctx.locale),
    total: formatNumber(electoral.total, ctx.locale),
  });
}

/** Whether the page draws a contact point: it has a source, and something to read or to open. */
function drawsContact(point: ContactPointView): boolean {
  if (parseSafeUrl(point.sourceUrl, SOURCE_URL_MAX) === null) {
    return false;
  }
  switch (point.kind) {
    case 'hours':
      return officeHoursLines(point.value).length > 0;
    case 'social_account':
    case 'meeting_link':
    case 'contact_page':
      return parseSafeUrl(point.value, SOURCE_URL_MAX) !== null;
    case 'phone':
    case 'office_mailbox':
    case 'postal_address':
      return true;
    default:
      // A kind this build does not know has no words here.
      return false;
  }
}

/** Whether anything is known of how to reach the office: a contact point, or a page of its government. */
function hasContact(office: OfficeDetail): boolean {
  return (
    (sentOrNull(office.contactPoints) ?? []).some(drawsContact) ||
    [office.contactUrl, office.bodyPageUrl].some((url) => sourceDomain(sentOrNull(url)) !== null)
  );
}

/** One part of the page while it is closed: its name, and what it says at a glance. */
export type OfficePartHead = { id: OfficeDetailId; title: string; line: string | null };

/**
 * The parts of the office's page behind their links, in one order for every office (D-1175). Each is
 * there only where the page has something to show in it, so no link opens an empty part.
 * `pastTerms`: how many people who held it before are on file, where the page has read more of them.
 */
export function officePartHeads(
  office: OfficeDetail,
  depth: OfficeDepth,
  t: TFunction,
  ctx: PageCtx,
  pastTerms: number = sentOrNull(office.pastHolders)?.count ?? 0,
): OfficePartHead[] {
  const ended = sentOrNull(office.endedOn) !== null;
  const heads: OfficePartHead[] = [];
  const add = (id: OfficeDetailId, title: string, line: string | null = null): void => {
    heads.push({ id, title, line });
  };
  const votes = presentVotes(office, t, ctx);
  if (votes !== null) {
    add('votes', t('office:section.votes'), votes.line);
  }
  if (!ended && depth.electoral !== null) {
    add('electoral', t('office:section.electoral'), electoralSaid(depth.electoral, t, ctx));
  }
  const win = ended ? null : presentWin(office, t, ctx.locale);
  if (win !== null) {
    add('win', t('office:section.win'), win.line);
  }
  if (office.results.length > 0) {
    add('results', t('office:section.results'), presentNewestResult(office, t));
  }
  if (
    presentPay(office, t, ctx, depth).length > 0 ||
    (sentOrNull(office.payYears)?.length ?? 0) > 0
  ) {
    add('pay', t('office:section.pay'));
  }
  if (office.powers.length > 0) {
    add('controls', t('office:section.controls'));
  } else if (presentBudget(office, t, ctx, depth) !== null) {
    add('controls', t('office:section.budget'));
  }
  const [seats] = ended ? [] : (presentBoard(office, t, depth) ?? []);
  if (seats !== undefined) {
    add('board', t('office:section.board'), seats.value.text);
  }
  if (!ended && office.lean.points !== null) {
    const { lean } = office;
    add('lean', t('office:section.lean'), leanLabel(lean.points, lean.basis, t)?.text ?? null);
  }
  if (pastTerms > 0) {
    add(
      'past',
      t('office:past.title'),
      t('office:past.terms', { count: pastTerms, total: formatNumber(pastTerms, ctx.locale) }),
    );
  }
  add('where', t('office:section.where'));
  if (hasContact(office)) {
    add('contact', t('office:contact.title'));
  }
  return heads;
}
