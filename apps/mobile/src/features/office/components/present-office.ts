import { buildOfficeHeroModel, illustrationFor, openSeatLines } from '@citizenrun/cards';
import type { CardContext } from '@citizenrun/cards';
import {
  assertNever,
  closingDayNotKnown,
  comingVoteDay,
  comingVoteKind,
  capitalized,
  comingVoteLine,
  contactLinkLabel,
  filingStanding,
  filledAt,
  firstSentence,
  formatCompact,
  formatDate,
  formatLocalTime,
  formatMoney,
  formatWholeMoney,
  formatNumber,
  isAbout,
  noDateText,
  officePlace,
  partyLabel,
  payMinimum,
  roundDiv,
  standingWindow,
  statesTermEnd,
  termHasRun,
  sentOrNull,
  unnamedSeatLines,
  whereToVoteUrl,
} from '@citizenrun/shared';
import type { CandidacyView, FieldMeta, Issue, OfficeDetail, TFunction } from '@citizenrun/shared';
import { joinDots, partyWords, presentRoleLine } from '@citizenrun/shared/pages/words';

import type { OfficeReadyData } from '@/features/office/view-models/office.types';
import { officeComingVotes } from '@/features/office/view-models/office-votes';
import type { DiscussSubject } from '@/lib/discuss-slot';
import type { PersonEntry } from '@/lib/view-models/common.types';
import { DEPTH_TEST_IDS, officeDepthOf, partyFactsOf, proofOf } from '@/lib/view-models/depth';
import type { HolderDepth, OfficeDepth, PartyFacts, Proof } from '@/lib/view-models/depth.types';
import type { SignUpSubject } from '@/lib/view-models/sign-up.types';
import type { ActionRowProps } from '@/ui/components/action-row';
import type { BigNumberProps } from '@/ui/components/big-number';
import type { NoticeProps } from '@/ui/components/notice';
import type { PersonRowProps } from '@/ui/components/person-row';
import type { PillProps } from '@/ui/components/pill';
import { toDisplayValue } from '@/ui/display-value';
import type { DisplayValue } from '@/ui/display-value';
import {
  deadlineDate,
  deadlineInputOfElection,
  formatList,
  issueShortName,
  presentOfficeToggles,
  presentPersonRow,
  presentRunSlot,
  sourceDomain,
} from '@/ui/present';
import { COUNTED_DAYS } from '@/ui/present/counted-days';

import { OFFICE_TEST_IDS } from './office-test-ids';

// SCR-office-slug: one presenter per block of the page. The page says the facts, and nothing about
// how sure they are, when they were checked or how they were gathered (D-1175). Each turns the
// office into the props its block lays out; none reads a clock, a hook or the screen. The depth
// facts (D-944) are read from the page's `depth`, which a presenter works out from the office where
// it is not given.

/** The blocks of the page an address can open or the page can move to. */
export type OfficeBlockId =
  | 'hero'
  | 'now'
  | 'notices'
  | 'about'
  | 'holders'
  | 'running'
  | 'lastBallot'
  | 'more'
  | OfficeDetailId;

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

/** A fact of the page with the key it is listed by. */
export type Fact = {
  key: string;
  label: string;
  value: DisplayValue;
  /** The caption under the value: its period, what it counts. */
  line?: string | null;
  /** "up to" or "at least" before a figure that is a limit the law sets and not the pay. */
  qualifier?: 'upTo' | 'atLeast';
  testID: string;
};

type PayPeriod = NonNullable<OfficeDetail['payPeriod']>;
type FitsDayJob = NonNullable<OfficeDetail['fitsDayJob']>;
type MeetingTime = NonNullable<OfficeDetail['meetingTimes']>[number];
type Benefit = NonNullable<OfficeDetail['benefits']>[number];

/** From this many cents the pay figure is written compact, and from this many the budget is. */
const PAY_COMPACT_FROM_CENTS = 10_000_000;
const BUDGET_COMPACT_FROM_CENTS = 100_000_000;
const CENTS_PER_DOLLAR = 100;

// ---------------------------------------------------------------------------------------------------
// Labels, and what may be stated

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

/**
 * Whether the page may state a value: its sources agree on it. Where they do not, the page says
 * nothing of it and never picks one (D-1175).
 */
function agreed(proof: Proof | null | undefined): boolean {
  return proof === null || proof === undefined || (proof.conflict?.length ?? 0) === 0;
}

function factOf(field: string, label: string, value: DisplayValue): Fact {
  return { key: field, label, value, testID: `${OFFICE_TEST_IDS.field}-${field}` };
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

/** Words drawn as written. "About" stands before a number, never before a sentence, a name or a date. */
function words(text: string | null): DisplayValue {
  return { text, about: false };
}

/** The first sentence of a text a source wrote, from a capital; null where there is none. */
function firstWords(text: string | null): DisplayValue {
  return words(text === null ? null : firstSentence(capitalized(text)));
}

/** Whether a fact has a value to draw. */
export function isKnown(row: Fact): boolean {
  return row.value.text !== null;
}

// ---------------------------------------------------------------------------------------------------
// Block 1: the hero

/** The place as written: the name alone for a state, else the name with the state's code. */
function placeLine(office: OfficeDetail, t: TFunction): string | null {
  const name = office.jurisdiction.name.trim();
  if (name === '') {
    return null;
  }
  return office.jurisdiction.kind === 'state'
    ? name
    : t('cards:place.inState', { place: name, state: office.jurisdiction.state });
}

/** The office as the sign-up prompt shows it: its title, its place and the day filing closes. */
export function presentSignUpSubject(
  office: OfficeDetail,
  t: TFunction,
  ctx: CardContext,
): SignUpSubject {
  const place = placeLine(office, t);
  // The office's own day: null while its sources give two.
  const due = office.filingDeadline;
  const closes =
    due === null || office.filingStatus !== 'open'
      ? null
      : t('common:ui.closingPart.closes', {
          date: deadlineDate(due.date, due.timezone ?? office.jurisdiction.timezone, ctx),
        });
  return {
    kind: 'office',
    title: office.title,
    detail:
      place !== null && closes !== null ? t('office:lead.placeAndDate', { place, closes }) : place,
    illustration: illustrationFor(office.officeTypeId),
  };
}

export type HeroProps = {
  /** The lead issue behind its tile, or the office's level alone. */
  pill: PillProps;
  /** The office's title as written: the page's heading. */
  title: string;
  /** The place; none where it is not known. */
  lines: string[];
  illustrationId: string;
};

/** Block 1: the hero. What the office is and where, with its drawing, and nothing else. */
export function presentHero(office: OfficeDetail, t: TFunction, ctx: CardContext): HeroProps {
  // The top of the office's canvas says the same things, so its words are read from the same model.
  const model = buildOfficeHeroModel(
    { office, featuredPerson: office.featuredOfficeholder, lastResult: null },
    t,
    ctx,
    { stickerAllowed: false, photoHrefFor: () => null },
  );
  const place = placeLine(office, t);
  return {
    pill: { label: model.kicker.label, issueId: model.kicker.issueId },
    title: office.title,
    lines: place === null ? [] : [place],
    illustrationId: model.illustrationId,
  };
}

/** The office as its discussion knows it: one for the office, however many seats it has. */
export function discussSubjectOf(office: OfficeDetail, t: TFunction): DiscussSubject {
  return {
    kind: 'office',
    id: office.id,
    slug: office.slug,
    name: office.title,
    place: placeLine(office, t),
  };
}

/** The one date of the page's top: what happens next, its day, and what belongs to that day. */
export type NextDate = {
  label: string;
  value: string;
  /** The hour filing closes, then the election the filing is for; null for neither. */
  line: string | null;
  daysLeft: DaysLeft | null;
  testID: string;
};

/**
 * The one date a person needs next (D-1175): the day filing closes while it can still be filed, or
 * the day it opens, and after that the next vote. Where sources differ on the closing day, that the
 * date is unavailable, with the vote under it; where none is on file, the same under the vote. Null
 * where there is no date.
 */
export function presentNextDate(
  office: OfficeDetail,
  t: TFunction,
  ctx: CardContext,
): NextDate | null {
  if (sentOrNull(office.endedOn) !== null || office.retiredAt !== null) {
    return null;
  }
  const [vote] = officeComingVotes(office, ctx.now);
  const { days, state, date, time } = closingOf(office, t, ctx);
  const notKnown = closingDayNotKnown(office, ctx.now);
  const voteLine = vote === undefined ? null : comingVoteLine(vote, t, ctx.locale, 'medium');
  if (date !== null && (state === 'open' || state === 'closes' || state === 'opens')) {
    const parts = [time, voteLine].filter((part): part is string => part !== null);
    return {
      label: state === 'opens' ? t('office:now.opens') : t('office:now.closes'),
      value: t('office:track.day', { date }),
      line: parts.length === 0 ? null : joinDots(parts, t),
      daysLeft: days,
      testID: OFFICE_TEST_IDS.nextDate,
    };
  }
  if (state === 'disputed') {
    return {
      label: t('office:now.closes'),
      value: t('common:dateUnavailable'),
      line: voteLine,
      daysLeft: null,
      testID: OFFICE_TEST_IDS.nextDate,
    };
  }
  if (vote !== undefined) {
    return {
      label: comingVoteKind(vote, t),
      value: comingVoteDay(vote, t, ctx.locale, 'weekday'),
      // Why nobody can file for it any more, or that the day they have to is not on file.
      line:
        state !== 'closed'
          ? notKnown
            ? t('common:ui.closingRow.unknown')
            : null
          : date === null
            ? t('common:ui.closingRow.closedNoDay')
            : t('common:ui.closing.closed', { date }),
      daysLeft: null,
      testID: OFFICE_TEST_IDS.nextDate,
    };
  }
  const why = noDateText(office, t, ctx.locale);
  if (why === null && !notKnown) {
    return null;
  }
  return {
    label: why === null ? t('office:now.closes') : t('office:now.nextElection'),
    value: why ?? t('common:dateUnavailable'),
    line: null,
    daysLeft: null,
    testID: OFFICE_TEST_IDS.nextDate,
  };
}

export type VoteRow = { key: string; kind: string; day: string };

/**
 * Every vote on the office still to come, where there is more than the one the page's top can say:
 * with a primary next, the day of the general election. `line` is the first later vote that is sure
 * to be held. Null where one vote or none is to come.
 */
export function presentVotes(
  office: OfficeDetail,
  t: TFunction,
  ctx: CardContext,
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

export type OpenSeat = { title: string; line: string | null; testID: string };

/**
 * That the seat is open and why, or the featured holder where the page lists nobody; null for
 * neither. The one seat of an office without a name says why: "Vacant since Sep 30, 2026". A seat is
 * called open only where it is known to be vacant, never because we count its holder's terms or miss
 * them among the candidates. Where nobody is on file and no reason either, that no holder is listed:
 * silence would read as an empty seat.
 */
export function presentOpenSeat(
  office: OfficeDetail,
  officeholders: OfficeReadyData['officeholders'],
  t: TFunction,
  locale: string,
): OpenSeat | null {
  const testID = OFFICE_TEST_IDS.openSeat;
  const [unnamed] =
    office.seats === 1 && officeholders.length === 0 && sentOrNull(office.endedOn) === null
      ? unnamedSeatLines(office, t, locale)
      : [];
  if (office.openSeat === 'vacant') {
    const { line1, line2 } = openSeatLines(t);
    return { title: line1, line: unnamed?.reason ?? line2, testID };
  }
  if (unnamed !== undefined) {
    return { title: unnamed.reason, line: null, testID };
  }
  if (officeholders.length > 0) {
    return null;
  }
  const featured = office.featuredOfficeholder;
  if (featured !== null && sentOrNull(office.featuredHolderTermEndedOn) === null) {
    return { title: featured.name, line: t('office:holder.current'), testID };
  }
  const isListed = office.retiredAt === null && sentOrNull(office.endedOn) === null;
  // A board says under its own head why its seats have no name.
  return isListed && unnamedSeatLines(office, t, locale).length === 0
    ? { title: t('office:unnamed.notListed'), line: null, testID: OFFICE_TEST_IDS.holderNotListed }
    : null;
}

/** The official page of the state on where to vote; null without one, and until a vote is near. */
export function presentWhereToVote(
  office: OfficeDetail,
  t: TFunction,
  ctx: CardContext,
): { label: string; href: string } | null {
  const href = whereToVoteUrl(
    sentOrNull(office.voterInfoUrl),
    officeComingVotes(office, ctx.now),
    office.jurisdiction.timezone,
    ctx.now,
  );
  return href === null ? null : { label: t('office:vote.where'), href };
}

/**
 * What the office pays, as one fact: the amount with its period under it, or the word for an unpaid
 * office. Where only a limit the law sets is known, that figure with "up to" or "at least" before it:
 * never as the pay (D-317). Null where neither is known, or its sources do not agree.
 */
export function presentPayFact(
  office: OfficeDetail,
  t: TFunction,
  ctx: CardContext,
  depth: OfficeDepth = officeDepthOf(office),
): Fact | null {
  const testID = `${OFFICE_TEST_IDS.field}-payAmountCents`;
  const base = { key: 'payAmountCents', label: t('cards:fact.pay'), testID };
  if (office.payKind === 'none') {
    return agreed(depth.proofs['payKind'])
      ? { ...base, value: words(t('office:pay.unpaid')) }
      : null;
  }
  const pay = payOf(office);
  if (pay.cents !== null) {
    return agreed(depth.proofs[pay.field])
      ? {
          ...base,
          value: toDisplayValue({ value: pay.cents, meta: pay.proof }, (cents) =>
            formatPayFigure(cents, t, ctx),
          ),
          line: payCaption(office, pay.period, t),
        }
      : null;
  }
  const max = payMaxOf(depth);
  if (max !== null) {
    return agreed(max.proof)
      ? {
          ...base,
          value: words(formatPayFigure(max.cents, t, ctx)),
          qualifier: 'upTo',
          line:
            max.period === null
              ? t('office:pay.upToCaptionNoPeriod')
              : t('office:pay.upToCaption', { period: payPeriodLabel(max.period, t) }),
        }
      : null;
  }
  const min = payMinimum(office);
  return min === null || !agreed(depth.proofs['payMinCents'])
    ? null
    : {
        ...base,
        testID: `${OFFICE_TEST_IDS.field}-payMinCents`,
        value: words(formatPayFigure(min.cents, t, ctx)),
        qualifier: 'atLeast',
        line: t('office:pay.atLeastCaption', { period: payPeriodLabel(min.period, t) }),
      };
}

/** What stands under the pay: its period, and that benefits come with it. */
function payCaption(office: OfficeDetail, period: PayPeriod | null, t: TFunction): string | null {
  if (period === null) {
    return null;
  }
  const label = payPeriodLabel(period, t);
  return (office.benefits?.length ?? 0) > 0
    ? t('office:lead.payAndBenefits', { period: label })
    : label;
}

// ---------------------------------------------------------------------------------------------------
// Block 2: the standing notices

export type OfficeNotice = Omit<NoticeProps, 'below'> & { key: string; testID: string };

export type EndedNotice = {
  text: string;
  /** The government that took its place, by name; null where no source gives one. */
  successor: string | null;
  /** The same office there; null where that government has none on file. */
  link: { label: string; href: string } | null;
};

/**
 * The first notice of an office whose government has ended (D-1111): the last day, and the successor
 * where a source gives one. Null for every other office.
 */
export function presentEndedNotice(
  office: OfficeDetail,
  t: TFunction,
  ctx: CardContext,
): EndedNotice | null {
  const ended = sentOrNull(office.ended);
  if (ended === null) {
    return null;
  }
  const { successor } = ended;
  const there = successor?.office ?? null;
  return {
    text: t('office:notice.ended', { date: formatDate(ended.on, ctx.locale, 'long') }),
    successor:
      successor === null
        ? null
        : t('office:notice.successor', { place: officePlace(successor.name, successor.state) }),
    link:
      there === null
        ? null
        : {
            label: t('office:notice.successorOffice', { office: there.title }),
            href: `/office/${there.slug}`,
          },
  };
}

/**
 * What happened to the office, as the notices under its top: that it is no longer listed, and who
 * elects a party's precinct seat (D-942 O-F). An office whose government has ended has neither: its
 * own notice says all of it.
 */
export function presentNotices(
  office: OfficeDetail,
  t: TFunction,
  partySeat: OfficeDepth['partySeat'] = officeDepthOf(office).partySeat,
): OfficeNotice[] {
  const notices: OfficeNotice[] = [];
  if (sentOrNull(office.endedOn) !== null) {
    return notices;
  }
  if (office.retiredAt !== null) {
    notices.push({
      key: 'retired',
      kind: 'warning',
      text: t('office:notice.retired'),
      testID: `${OFFICE_TEST_IDS.notice}-retired`,
    });
  }
  if (partySeat !== null) {
    notices.push({
      key: 'party-seat',
      kind: 'info',
      text: t('office:notice.partySeat', {
        party: partyLabel(partySeat.party, t),
        precinct: partySeat.precinctLabel,
      }),
      testID: DEPTH_TEST_IDS.officeNoticePartySeat,
    });
  }
  return notices;
}

// ---------------------------------------------------------------------------------------------------
// The pay

export type Pay = {
  cents: number | null;
  period: PayPeriod | null;
  /** The field whose proof stands behind the amount. */
  field: 'payAmountCents' | 'payAnnualCents';
  proof: FieldMeta | null;
};

/**
 * The pay the page states: the amount with its own period, else the yearly figure. A yearly figure
 * also stands in for an amount whose period is not known, so no amount is given a period it was
 * not sent with.
 */
export function payOf(office: OfficeDetail): Pay {
  const { payAmountCents, payAnnualCents, payPeriod, fieldMeta } = office;
  if (payAmountCents !== null && (payPeriod !== null || payAnnualCents === null)) {
    return {
      cents: payAmountCents,
      period: payPeriod,
      field: 'payAmountCents',
      proof: fieldMeta.payAmountCents ?? null,
    };
  }
  if (payAnnualCents !== null) {
    return {
      cents: payAnnualCents,
      period: 'year',
      field: 'payAnnualCents',
      proof: fieldMeta.payAnnualCents ?? null,
    };
  }
  return { cents: null, period: null, field: 'payAmountCents', proof: null };
}

/** The most the law allows the office to be paid, where that is known (D-942 O-C). */
export function payMaxOf(
  depth: OfficeDepth,
): { cents: number; period: PayPeriod | null; proof: Proof | null } | null {
  const { max, maxPeriod } = depth.pay;
  return max.value === null ? null : { cents: max.value, period: maxPeriod, proof: max.proof };
}

/** The name an issue is shown by: its short name, else the name it is stored with, else its id. */
export function issueName(issueId: string, issues: readonly Issue[], t: TFunction): string {
  return (
    issueShortName(issueId, t) ??
    issues.find((issue) => issue.id === issueId)?.name ??
    issueId.replaceAll('-', ' ')
  );
}

// ---------------------------------------------------------------------------------------------------
// Block 4: where it is

/** The line of an office only the members of a body vote for; null for every other. */
export function presentMembersLine(
  office: Pick<OfficeDetail, 'electorate'>,
  t: TFunction,
): string | null {
  return office.electorate === 'members' ? t('office:electorate.members') : null;
}

// ---------------------------------------------------------------------------------------------------
// Block 5: pay and time

/** A sum of money in whole dollars, compact: "$174K". */
function compactMoney(cents: number, t: TFunction, ctx: CardContext): string {
  return t('office:money.compact', {
    amount: formatCompact(roundDiv(cents, CENTS_PER_DOLLAR), ctx.locale, t),
  });
}

/** The pay figure: whole below $100,000, compact from there, so it fits the narrowest measure. */
export function formatPayFigure(cents: number, t: TFunction, ctx: CardContext): string {
  return cents < PAY_COMPACT_FROM_CENTS
    ? formatWholeMoney(cents, ctx.locale)
    : compactMoney(cents, t, ctx);
}

/** The budget figure: whole below $1,000,000, compact from there. */
export function formatBudgetFigure(cents: number, t: TFunction, ctx: CardContext): string {
  return cents < BUDGET_COMPACT_FROM_CENTS
    ? formatMoney(cents, ctx.locale)
    : compactMoney(cents, t, ctx);
}

function payPeriodLabel(period: PayPeriod | null, t: TFunction): string {
  switch (period) {
    case 'year':
      return t('office:pay.periodYear');
    case 'month':
      return t('office:pay.periodMonth');
    case 'meeting':
      return t('office:pay.periodMeeting');
    case 'day':
      return t('office:pay.periodDay');
    case null:
      return t('office:pay.label');
    default:
      return assertNever(period);
  }
}

/** A sum with the period it is paid by: "$60,000 a year"; the sum alone where no period is known. */
export function amountWithPeriod(
  cents: number,
  period: PayPeriod | null,
  t: TFunction,
  ctx: CardContext,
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

/** The length of a term as a fact; null where it is not known, or its sources do not agree. */
function termFact(office: OfficeDetail, depth: OfficeDepth, t: TFunction): Fact | null {
  if (office.termYears === null || !agreed(depth.proofs['termYears'])) {
    return null;
  }
  return factOf(
    'termYears',
    fieldLabel('termYears', t),
    toDisplayValue({ value: office.termYears, meta: office.fieldMeta.termYears ?? null }, (count) =>
      t('office:pay.termValue', { count }),
    ),
  );
}

export type AboutProps = {
  /** What the office does, in the first sentence on file of what it controls; null where none is. */
  description: string | null;
  /** How a party seat is filled where nobody files for it; null for every other seat. */
  filled: string | null;
  /** The pay and the term, as far as they are known. */
  facts: Fact[];
  /** Who may vote, where that is not everybody; null elsewhere. */
  members: string | null;
};

/** Below the first view: one sentence of what the office does, then its pay and its term. */
export function presentAbout(
  office: OfficeDetail,
  t: TFunction,
  ctx: CardContext,
  depth: OfficeDepth = officeDepthOf(office),
): AboutProps {
  const description = office.powers.map((power) => power.description).find((text) => text !== '');
  const at = filledAt(office);
  let filled: string | null = null;
  if (at !== null) {
    filled =
      at === 'caucus' ? t('office:partySelection.caucus') : t('office:partySelection.partyMeeting');
  }
  return {
    description: description ?? null,
    filled,
    members: presentMembersLine(office, t),
    facts: [presentPayFact(office, t, ctx, depth), termFact(office, depth, t)].filter(
      (each): each is Fact => each !== null,
    ),
  };
}

/**
 * Pay and time in detail: what the page's top does not say. The most the pay can rise to, the hours,
 * the benefits, when it meets, and what follows from them. A fact nobody knows, and one whose sources
 * do not agree, is not drawn.
 */
export function presentPay(
  office: OfficeDetail,
  t: TFunction,
  ctx: CardContext,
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

// ---------------------------------------------------------------------------------------------------
// Block 6: what it controls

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

// ---------------------------------------------------------------------------------------------------
// Block 7: the budget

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
  ctx: CardContext,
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

// ---------------------------------------------------------------------------------------------------
// Block 3b: how it is won

export type ElectoralProps = {
  number: BigNumberProps;
  /** The Vice President's line: elected on one ticket with the President. */
  jointTicket: { text: string; href: string | null } | null;
};

/** The office type of the Vice President, who is elected on the President's ticket. */
const VICE_PRESIDENT = 'us-vice-president';

/**
 * Block 3b: the electoral votes that win the office, of how many (D-943). Null for every office
 * that is not won by electoral votes. The Vice President's page says the two are elected on one
 * ticket, and links to the President where the office is sent.
 */
export function presentElectoral(
  office: OfficeDetail,
  t: TFunction,
  ctx: CardContext,
  depth: OfficeDepth = officeDepthOf(office),
): ElectoralProps | null {
  const { electoral } = depth;
  if (electoral === null) {
    return null;
  }
  const count = formatNumber(electoral.votesToWin, ctx.locale);
  const total = formatNumber(electoral.total, ctx.locale);
  const said = t('office:electoral.a11y', { count, total });
  const ticket = electoral.jointTicketWith;
  return {
    number: {
      value: words(count),
      label: t('office:electoral.ofTotal', { total }),
      size: 'display',
      itemKey: `office:${office.id}:electoral`,
      accessibilityLabel: said,
      testID: DEPTH_TEST_IDS.officeElectoral,
    },
    jointTicket:
      office.officeTypeId === VICE_PRESIDENT
        ? {
            text: t('office:electoral.jointTicket'),
            href: ticket === null ? null : `/office/${ticket.slug}`,
          }
        : null,
  };
}

// ---------------------------------------------------------------------------------------------------
// Blocks 10 and 11: who holds it, and the board

type HolderItem = OfficeReadyData['officeholders'][number];
type Holder = HolderItem['holder'];

export type HolderRow = {
  person: PersonRowProps;
  /** "Faces a retention vote on Nov 7, 2028."; null where the holder faces none. */
  retention: string | null;
  /** That the holder is not in the next race for the seat; null where nothing says so. */
  leaving: string | null;
};

/** The depth facts of one holder: the entry at the holder's place, else the one of the same person. */
function holderDepthOf(
  depth: OfficeDepth,
  officeholders: OfficeReadyData['officeholders'],
  holder: Holder,
): HolderDepth | undefined {
  const index = officeholders.findIndex((each) => each.holder === holder);
  const placed = depth.holders[index];
  return placed !== undefined && placed.personId === holder.person.id
    ? placed
    : depth.holders.find((each) => each.personId === holder.person.id);
}

/**
 * The day the holder's term was to end, whatever it rests on. The term stays attached to the seat: a
 * date before the holder took the seat is not this term's.
 */
function ownTermEnd(each: HolderDepth | undefined): string | null {
  const value = each?.termEndsOn.value ?? null;
  const since = each?.since.value ?? null;
  return value !== null && since !== null && value < since ? null : value;
}

/** The day the holder's term ends, where the row states it. */
function shownTermEnd(each: HolderDepth | undefined): string | null {
  if (each === undefined) {
    return null;
  }
  // The mark is the bundle's own statement, and says more than the date the term was to end.
  if (each.termEndedOn.value !== null) {
    return each.termEndedOn.value;
  }
  const meta = each.termEndsOn.proof?.meta ?? null;
  return meta !== null && statesTermEnd(meta) ? ownTermEnd(each) : null;
}

/** Whether a stated term end is past by the office's own calendar: it is then never said as ahead (D-1111). */
function termOver(office: OfficeDetail, termEnd: string | null, ctx: CardContext): boolean {
  return termEnd !== null && termHasRun(termEnd, office.jurisdiction.timezone, ctx.now);
}

/**
 * One holder as the page words them, at its top and in "Who holds it" alike (D-944): the year the
 * holder took the seat, the day the term ends or ran to and the party on one line. A term that ended
 * by law with nobody after it says so (D-1111).
 */
function holderParts(
  office: OfficeDetail,
  item: HolderItem,
  each: HolderDepth | undefined,
  testID: string,
  t: TFunction,
  ctx: CardContext,
): PersonRowProps {
  const { holder, entry } = item;
  const { person } = entry;
  // A seat that closed with its government states that day, not its term's.
  const closedOn = sentOrNull(holder.until);
  const termEnd = closedOn === null ? shownTermEnd(each) : null;
  const end = termEnd === null ? null : formatDate(termEnd, ctx.locale, 'medium');
  const ended = sentOrNull(holder.termEndedOn) !== null;
  // A term that ended by law is over on the API's word, whatever this clock says.
  const over = ended || termOver(office, termEnd, ctx);
  // A last day that has passed and is not stated: the words of a holder of today would be untrue.
  const past = closedOn === null && termEnd === null && termOver(office, ownTermEnd(each), ctx);
  const year = holder.since === null ? null : holder.since.slice(0, 4);
  let line: string;
  if (closedOn !== null) {
    // The seat closed with its government, whatever the term's own end was to be (D-1111).
    const last = formatDate(closedOn, ctx.locale, 'medium');
    line =
      holder.seatLabel !== null && holder.seatLabel !== ''
        ? t('office:holder.endedSeat', { seat: holder.seatLabel, end: last })
        : year === null
          ? t('office:holder.endedUntil', { end: last })
          : t('office:holder.endedFrom', { since: year, end: last });
  } else if (holder.seatLabel !== null && holder.seatLabel !== '') {
    const seat =
      year === null || ended || past
        ? holder.seatLabel
        : t('office:holder.seatSince', {
            seat: holder.seatLabel,
            since: t('office:holder.since', { year }),
          });
    line =
      end === null
        ? seat
        : over
          ? t('office:holder.termRan', { holder: seat, date: end })
          : t('office:holder.term', { holder: seat, date: end });
  } else if (year !== null) {
    line = past
      ? t('office:holder.took', { since: year })
      : end === null
        ? t('office:holder.since', { year })
        : ended
          ? t('office:holder.tookRan', { since: year, end })
          : over
            ? t('office:holder.sinceRan', { since: year, end })
            : t('office:holder.sinceUntil', { since: year, end });
  } else {
    line = past
      ? t('office:holder.lastKnown')
      : end === null
        ? t('office:holder.current')
        : over
          ? t('office:holder.ran', { end })
          : t('office:holder.until', { end });
  }
  // Where another source names somebody else, nobody is said to hold the office for certain.
  const said = each?.name?.disputed === true ? t('office:holder.lastKnown') : line;
  const party = partyWords(each?.party ?? partyFactsOf(person, office.partisan), t);
  return {
    image: person.photo === null ? null : { key: person.photo.key, url: person.photo.url },
    name: person.name,
    handle: null,
    tag: null,
    action: null,
    href: entry.href,
    testID,
    line: party === null ? said : joinDots([said, party], t),
    note: null,
  };
}

/**
 * That a holder has reached the term limit, or is not running. The answer sends it only while it
 * speaks for the next vote on the seat. A term limit no source states is a count, and is not said.
 */
function leavingLine(holder: Holder, t: TFunction): string | null {
  const leaving = sentOrNull(holder.leaving);
  const proof = proofOf(leaving?.meta);
  if (leaving === null || proof === null || !agreed(proof)) {
    return null;
  }
  const counted = leaving.meta.derived !== undefined;
  if (leaving.reason === 'term_limited') {
    return counted ? null : t('office:holder.termLimited');
  }
  return counted ? t('office:holder.notFiled') : t('office:holder.notRunning');
}

/** Every holder as the same row, in the order sent. */
export function presentHolders(
  office: OfficeDetail,
  officeholders: OfficeReadyData['officeholders'],
  t: TFunction,
  ctx: CardContext,
  depth: OfficeDepth = officeDepthOf(office),
  roles: OfficeReadyData['roles'] = {},
): HolderRow[] {
  return officeholders.map((item): HolderRow => {
    const { holder } = item;
    const each = holderDepthOf(depth, officeholders, holder);
    const row = holderParts(
      office,
      item,
      each,
      `${OFFICE_TEST_IDS.holder}-${holder.person.id}`,
      t,
      ctx,
    );
    const duty = presentRoleLine(roles[holder.person.id] ?? [], t);
    const retentionNext = each?.retentionNext ?? null;
    return {
      person: duty === null ? row : { ...row, duty },
      leaving: leavingLine(holder, t),
      retention:
        retentionNext === null
          ? null
          : t('office:holder.retentionNext', {
              date: formatDate(retentionNext, ctx.locale, 'medium'),
            }),
    };
  });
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

// ---------------------------------------------------------------------------------------------------
// Who is running

export type RunningProps = {
  /** The number of people who filed or say they are running, for the section's head. */
  count: string;
  /** The people who filed, one row each in the order they were sent; every row has the same id. */
  rows: PersonRowProps[];
  showAll: { label: string; onPress: () => void; testID: string } | null;
  /** The people who say they are running, under their own head; null where nobody does. */
  declared: {
    head: string;
    rows: PersonRowProps[];
    showAll: { label: string; onPress: () => void; testID: string } | null;
  } | null;
};

/** The rows of the people who say they are running: plain person rows, marked as not verified. */
function presentDeclared(
  declaredRunners: OfficeReadyData['declaredRunners'],
  t: TFunction,
  ctx: CardContext,
): RunningProps['declared'] {
  if (declaredRunners.total === 0) {
    return null;
  }
  const { onShowAll } = declaredRunners;
  return {
    head: t('office:running.says'),
    rows: declaredRunners.entries.map(({ declaration, entry }, index) =>
      presentPersonRow(
        {
          kind: 'declaration',
          declaration,
          // The account's page, or the page of the person the account owns.
          href: entry.href,
          testID: `${OFFICE_TEST_IDS.declaredRunner}-${String(index)}`,
        },
        t,
        ctx,
      ),
    ),
    showAll:
      onShowAll === null
        ? null
        : {
            label: t('office:running.showAll', {
              count: formatNumber(declaredRunners.total, ctx.locale),
            }),
            onPress: onShowAll,
            testID: OFFICE_TEST_IDS.declaredShowAll,
          },
  };
}

/**
 * One filed candidate as C-PersonRow props. With `party`, the party as the race's ballot reads it
 * follows the status (D-944).
 */
export function presentCandidateRow(
  item: { candidacy: CandidacyView; entry: PersonEntry },
  t: TFunction,
  ctx: CardContext,
  party?: PartyFacts,
): PersonRowProps {
  return presentPersonRow(
    {
      kind: 'candidate',
      entry: item.entry,
      candidacy: item.candidacy,
      ...(party === undefined ? {} : { party }),
      testID: OFFICE_TEST_IDS.candidateRow,
    },
    t,
    ctx,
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

/** The people who filed, then the people who say they are running. */
export function presentRunning(
  candidates: OfficeReadyData['candidates'],
  declaredRunners: OfficeReadyData['declaredRunners'],
  t: TFunction,
  ctx: CardContext,
  partyOf: (candidacy: CandidacyView) => PartyFacts | undefined = () => undefined,
): RunningProps {
  const count = formatNumber(candidates.total, ctx.locale);
  const { onShowAll } = candidates;
  return {
    count: formatNumber(candidates.total + declaredRunners.total, ctx.locale),
    rows: candidates.entries.map((item) =>
      presentCandidateRow(item, t, ctx, partyOf(item.candidacy)),
    ),
    showAll:
      onShowAll === null
        ? null
        : {
            label: t('office:running.showAll', { count }),
            onPress: onShowAll,
            testID: OFFICE_TEST_IDS.runningShowAll,
          },
    declared: presentDeclared(declaredRunners, t, ctx),
  };
}

// ---------------------------------------------------------------------------------------------------
// The actions, the action card and an error's sentence

/** The action row of the office, the same in the sticky bar and in the action card. */
export function presentActions(
  office: OfficeDetail,
  actions: OfficeReadyData['actions'],
  t: TFunction,
): Omit<Extract<ActionRowProps, { kind: 'office' }>, 'layout'> {
  return {
    kind: 'office',
    run: presentRunSlot(actions, t),
    ...presentOfficeToggles(office, actions),
    // Save stands with Share on the hero.
    onToggleBookmark: null,
    onRun: actions.onRun,
    itemKey: `office:${office.id}`,
    partTestIDs: {
      run: OFFICE_TEST_IDS.runButton,
      follow: OFFICE_TEST_IDS.followButton,
    },
    testID: OFFICE_TEST_IDS.actions,
  };
}

export type DaysLeft = { count: string | null; words: string };

/** Where filing stands, with the date and the hour that belong to it, as the page prints them. */
type Closing = {
  /**
   * `disputed`: two sources give two closing dates, and neither is printed. `closes`: the closing day
   * is known, and not whether filing is open.
   */
  state: 'none' | 'disputed' | 'opens' | 'closes' | 'open' | 'closed';
  /** Counted while filing is open, and in no other state. */
  days: DaysLeft | null;
  /** The day filing opens while it is not open yet, else the day it closes or closed. */
  date: string | null;
  /** The closing hour with its zone, only where a source states one. */
  time: string | null;
};

const NO_CLOSING: Closing = { state: 'none', days: null, date: null, time: null };

/** Where filing stands, by the day count while it is open and the dates a source gives. */
function closingOf(office: OfficeDetail, t: TFunction, ctx: CardContext): Closing {
  const election = office.nextElectionDetail;
  if (election === null || office.filingStatus === 'no_election') {
    // Closed for an election to come, with no day to say it of.
    return office.filingStatus === 'closed' ? { ...NO_CLOSING, state: 'closed' } : NO_CLOSING;
  }
  const { window, dispute } = deadlineInputOfElection(election, office);
  // The office can have closed since its answer was read, and the election's own status not know it.
  const status = office.filingStatus === 'closed' ? 'closed' : window.status;
  // Closed only once the last day a source gives has passed.
  const standing = filingStanding({ ...standingWindow(window, dispute), status }, ctx.now);
  if (window.closesOn === null || standing.state === 'none' || standing.state === 'unknown') {
    return NO_CLOSING;
  }
  if (standing.state === 'closed') {
    const date = dispute.closes !== null ? null : deadlineDate(window.closesOn, window.zone, ctx);
    return { ...NO_CLOSING, state: 'closed', date };
  }
  if (standing.state === 'opens') {
    const opensOn = dispute.opens ? null : window.opensOn;
    return {
      ...NO_CLOSING,
      state: 'opens',
      date: opensOn === null ? null : deadlineDate(opensOn, window.zone, ctx),
    };
  }
  if (dispute.closes !== null) {
    return { ...NO_CLOSING, state: 'disputed' };
  }
  const time =
    dispute.hour || window.closesTime === null
      ? null
      : formatLocalTime(window.closesTime, window.zone, t);
  let days: DaysLeft | null = null;
  if (standing.state === 'open' && standing.daysLeft <= COUNTED_DAYS) {
    days =
      standing.daysLeft === 0
        ? {
            count: null,
            words:
              time === null ? t('office:actionCard.lastDayNoHour') : t('office:actionCard.lastDay'),
          }
        : {
            count: formatNumber(standing.daysLeft, ctx.locale),
            words: t('office:actionCard.left', { count: standing.daysLeft }),
          };
  }
  return {
    state: standing.state,
    days,
    date: deadlineDate(window.closesOn, window.zone, ctx),
    time,
  };
}
