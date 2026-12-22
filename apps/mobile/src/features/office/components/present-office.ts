import { buildOfficeHeroModel } from '@citizenrun/cards';
import type { CardContext } from '@citizenrun/cards';
import {
  assertNever,
  filingWindowState,
  formatCompact,
  formatDate,
  formatLocalTime,
  formatMoney,
  formatNumber,
  isAbout,
  partyLabel,
  roundDiv,
} from '@citizenrun/shared';
import type {
  CandidacyView,
  DealInput,
  ElectionView,
  FieldMeta,
  FieldReportField,
  FilingTrack,
  Issue,
  OfficeDetail,
  TFunction,
} from '@citizenrun/shared';
import type { ReactElement } from 'react';

import type { OfficeReadyData } from '@/features/office/view-models/office.types';
import type { PersonEntry } from '@/lib/view-models/common.types';
import type { ActionRowProps } from '@/ui/components/action-row';
import type { BigNumberProps } from '@/ui/components/big-number';
import type { DeadlineBlockProps } from '@/ui/components/deadline-block';
import { closingLineText } from '@/ui/components/deadline-line';
import type { ClosingInput } from '@/ui/components/deadline-line';
import type { FactRowProps } from '@/ui/components/fact-row';
import type { FactTileProps } from '@/ui/components/fact-tile';
import type { IssueChipProps } from '@/ui/components/issue-chip';
import type { MeterProps } from '@/ui/components/meter';
import { miniMapText } from '@/ui/components/mini-map-still';
import type { MiniMapStillProps } from '@/ui/components/mini-map-still';
import type { NoticeProps } from '@/ui/components/notice';
import type { PersonRowProps } from '@/ui/components/person-row';
import type { PillProps } from '@/ui/components/pill';
import type { SourceLinkProps } from '@/ui/components/source-link';
import { toDisplayValue } from '@/ui/display-value';
import type { DisplayValue } from '@/ui/display-value';
import {
  deadlineDate,
  deadlineInputOfElection,
  formatList,
  issueShortName,
  presentDeadlineBlock,
  presentPersonRow,
  presentRunSlot,
  presentSources,
  sourceDomain,
  sourceLine,
} from '@/ui/present';
import type { SourceEntry } from '@/ui/present';

import { OFFICE_TEST_IDS } from './office-test-ids';

// SCR-office-slug: one presenter per block of the page. Each turns the office into the props its
// block lays out; none reads a clock, a hook or the screen.

/** The blocks of the page a control can scroll to. */
export type OfficeBlockId =
  | 'hero'
  | 'notices'
  | 'deal'
  | 'where'
  | 'pay'
  | 'controls'
  | 'budget'
  | 'results'
  | 'lean'
  | 'holders'
  | 'board'
  | 'filing'
  | 'effort'
  | 'sources'
  | 'running'
  | 'posts';

/** What a block can open or move on the page. */
export type OfficePageActions = {
  openSources: (title: string, sources: readonly SourceEntry[]) => void;
  openSteps: () => void;
  openReport: () => void;
  scrollToBlock: (id: OfficeBlockId) => void;
};

/** A fact row with the key it is listed by. */
export type Fact = FactRowProps & { key: string };

type Proofs = Readonly<Record<string, FieldMeta | undefined>>;
type Confidence = FieldMeta['confidence'];
type PayPeriod = NonNullable<OfficeDetail['payPeriod']>;
type FitsDayJob = NonNullable<OfficeDetail['fitsDayJob']>;
type MeetingTime = NonNullable<OfficeDetail['meetingTimes']>[number];
type Benefit = NonNullable<OfficeDetail['benefits']>[number];
type Power = OfficeDetail['powers'][number];

const CONFIDENCE_ORDER: Readonly<Record<Confidence, number>> = { low: 0, medium: 1, high: 2 };

/** From this many cents the pay figure is written compact, and from this many the budget is. */
const PAY_COMPACT_FROM_CENTS = 10_000_000;
const BUDGET_COMPACT_FROM_CENTS = 100_000_000;
const CENTS_PER_DOLLAR = 100;

/** Every field a proof of the page can stand behind, in the order the sources section lists them. */
const PAGE_FIELDS = [
  'payAmountCents',
  'payAnnualCents',
  'payKind',
  'payPeriod',
  'benefits',
  'hoursPerWeek',
  'fullTime',
  'meetingTimes',
  'payChangeNote',
  'termYears',
  'termLimitTerms',
  'budget',
  'seats',
  'bodySize',
  'seatsUpNext',
  'partisan',
  'partySelection',
  'electorateCount',
  'filingDeadline',
  'filingFeeCents',
  'signaturesRequired',
  'whereToFile',
  'electionDate',
] as const;

// ---------------------------------------------------------------------------------------------------
// Labels and proofs

/** The name of a field, by its camelCase name; a name this build does not know is shown as sent. */
export function fieldLabel(field: string, t: TFunction): string {
  // One literal call per field, so the catalog check can read every key.
  switch (field) {
    case 'title':
      return t('office:field.title');
    case 'seats':
      return t('office:field.seats');
    case 'bodySize':
      return t('office:field.bodySize');
    case 'seatsUpNext':
      return t('office:field.seatsUpNext');
    case 'termYears':
      return t('office:field.termYears');
    case 'termLimitTerms':
      return t('office:field.termLimitTerms');
    case 'partisan':
      return t('office:field.partisan');
    case 'payAnnualCents':
      return t('office:field.payAnnualCents');
    case 'payKind':
      return t('office:field.payKind');
    case 'payAmountCents':
      return t('office:field.payAmountCents');
    case 'payPeriod':
      return t('office:field.payPeriod');
    case 'payChangeNote':
      return t('office:field.payChangeNote');
    case 'benefits':
      return t('office:field.benefits');
    case 'hoursPerWeek':
      return t('office:field.hoursPerWeek');
    case 'fullTime':
      return t('office:field.fullTime');
    case 'meetingTimes':
      return t('office:field.meetingTimes');
    case 'filingFeeCents':
      return t('office:field.filingFeeCents');
    case 'signaturesRequired':
      return t('office:field.signaturesRequired');
    case 'whereToFile':
      return t('office:field.whereToFile');
    case 'eligibility':
      return t('office:field.eligibility');
    case 'electionDate':
      return t('office:field.electionDate');
    case 'filingOpens':
      return t('office:field.filingOpens');
    case 'filingDeadline':
      return t('office:field.filingDeadline');
    case 'petitionDue':
      return t('office:field.petitionDue');
    case 'fitsDayJob':
      return t('office:field.fitsDayJob');
    case 'termPayCents':
      return t('office:field.termPayCents');
    case 'effectiveHourlyCents':
      return t('office:field.effectiveHourlyCents');
    case 'budget':
      return t('office:field.budget');
    case 'partySelection':
      return t('office:field.partySelection');
    case 'electorateCount':
      return t('office:field.electorateCount');
    default:
      return field;
  }
}

/** The name of a field a report can be about (L-field-report-fields). */
export function reportFieldLabel(field: FieldReportField, t: TFunction): string {
  switch (field) {
    case 'title':
      return fieldLabel('title', t);
    case 'seats':
      return fieldLabel('seats', t);
    case 'body_size':
      return fieldLabel('bodySize', t);
    case 'seats_up_next':
      return fieldLabel('seatsUpNext', t);
    case 'term_years':
      return fieldLabel('termYears', t);
    case 'term_limit_terms':
      return fieldLabel('termLimitTerms', t);
    case 'partisan':
      return fieldLabel('partisan', t);
    case 'pay_annual_cents':
      return fieldLabel('payAnnualCents', t);
    case 'pay_kind':
      return fieldLabel('payKind', t);
    case 'pay_amount_cents':
      return fieldLabel('payAmountCents', t);
    case 'pay_period':
      return fieldLabel('payPeriod', t);
    case 'pay_change_note':
      return fieldLabel('payChangeNote', t);
    case 'benefits':
      return fieldLabel('benefits', t);
    case 'hours_per_week':
      return fieldLabel('hoursPerWeek', t);
    case 'full_time':
      return fieldLabel('fullTime', t);
    case 'meeting_times':
      return fieldLabel('meetingTimes', t);
    case 'filing_fee_cents':
      return fieldLabel('filingFeeCents', t);
    case 'signatures_required':
      return fieldLabel('signaturesRequired', t);
    case 'where_to_file':
      return fieldLabel('whereToFile', t);
    case 'eligibility':
      return fieldLabel('eligibility', t);
    case 'election_date':
      return fieldLabel('electionDate', t);
    case 'filing_opens':
      return fieldLabel('filingOpens', t);
    case 'filing_deadline':
      return fieldLabel('filingDeadline', t);
    case 'petition_due':
      return fieldLabel('petitionDue', t);
    default:
      return assertNever(field);
  }
}

/**
 * Every proof of the page, by field: the office's own, the budget's and the election date's. A
 * value that is not known has no entry.
 */
export function pageFieldMeta(office: OfficeDetail): Proofs {
  const { budget, nextElectionDetail } = office;
  const electionDate = nextElectionDetail?.electionDateMeta ?? null;
  return {
    ...office.fieldMeta,
    ...(budget.cents === null || budget.meta === null ? {} : { budget: budget.meta }),
    ...(electionDate === null ? {} : { electionDate }),
  };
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

/** The sheet entries of the given fields: one per distinct source, none for a field with no proof. */
function entriesFor(
  proofs: Proofs,
  fields: readonly string[],
  t: TFunction,
  ctx: CardContext,
): SourceEntry[] {
  return presentSources(
    proofs,
    fields.map((field) => ({ field, label: fieldLabel(field, t) })),
    t,
    ctx,
  );
}

/** A section's source rows: one per entry, each opening the sheet with all of the section's. */
function sourceRows(
  entries: readonly SourceEntry[],
  section: 'hero' | 'pay' | 'budget' | 'filing',
  t: TFunction,
  page: OfficePageActions,
): SourceLinkProps[] {
  return entries.map((entry, index) => ({
    confidence: entry.confidence,
    text: entry.line,
    onPress: () => {
      page.openSources(t('office:sources.title'), entries);
    },
    testID: `${OFFICE_TEST_IDS.sourceLink}-${section}-${String(index + 1)}`,
  }));
}

/** A fact row of the page. A known value with a proof opens that proof. */
function fact(
  field: string,
  label: string,
  value: DisplayValue,
  sources: readonly SourceEntry[],
  page: OfficePageActions,
): Fact {
  const row = { key: field, label, value, testID: `${OFFICE_TEST_IDS.field}-${field}` };
  if (value.text === null || sources.length === 0) {
    return row;
  }
  return {
    ...row,
    onPress: () => {
      page.openSources(label, sources);
    },
  };
}

function unique(fields: readonly string[]): string[] {
  return [...new Set(fields)];
}

// ---------------------------------------------------------------------------------------------------
// Block 1: the hero

/** A fact tile of the hero with the key it is listed by. */
export type HeroTile = FactTileProps & { key: string };

export type HeroProps = {
  /** The lead issue behind its tile, or the office's level alone. */
  pill: PillProps;
  /** The office's title as written: the page's heading. */
  title: string;
  /** The place, then the election. */
  lines: string[];
  illustrationId: string;
  /** What it pays, the votes it takes and the filing deadline, in that order. */
  tiles: HeroTile[];
  /** The holder as a row; an open seat and why it is open; null when neither is known. */
  holder:
    | { kind: 'person'; row: PersonRowProps }
    | { kind: 'words'; title: string; line: string | null; testID: string }
    | null;
  /** The sources the three tiles stand on. */
  sources: SourceLinkProps[];
};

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

/** The pay tile: the amount with its period under it, or the word for an unpaid office. */
function payTile(office: OfficeDetail, t: TFunction, ctx: CardContext): HeroTile {
  const tile = { key: 'pay', label: t('cards:fact.pay'), icon: 'coins' } as const;
  if (office.payKind === 'none') {
    return { ...tile, value: words(t('office:pay.unpaid')), valueRole: 'heading', line: null };
  }
  const pay = payOf(office);
  const value = toDisplayValue({ value: pay.cents, meta: pay.proof }, (cents) =>
    formatPayFigure(cents, t, ctx),
  );
  return {
    ...tile,
    value,
    valueRole: 'numeral',
    // A period stands under an amount, never under the unknown tag.
    line: value.text === null || pay.period === null ? null : payPeriodLabel(pay.period, t),
  };
}

/** The deadline tile: the closing date and the closing line, with the days left while filing is open. */
function deadlineTile(office: OfficeDetail, t: TFunction, ctx: CardContext): HeroTile {
  const { days, closingLine } = closingOf(office, t, ctx);
  const election = office.nextElectionDetail;
  const window =
    election === null || office.filingStatus === 'no_election'
      ? null
      : deadlineInputOfElection(election, office).window;
  const closesOn = window?.closesOn ?? null;
  const tile = {
    key: 'deadline',
    label: fieldLabel('filingDeadline', t),
    icon: 'calendar',
    // A date is never an estimate: it is printed as its source gives it. A date that stands alone
    // is still a catalog string, so a language can set it its own way.
    value: words(
      closesOn === null
        ? null
        : t('office:track.day', { date: deadlineDate(closesOn, window?.zone ?? null, ctx) }),
    ),
    valueRole: 'heading',
    line: closingLine,
    // The count follows the clock: the id is what a journey's screenshot masks.
    testID: OFFICE_TEST_IDS.heroDeadlineLive,
  } as const;
  if (days === null) {
    return { ...tile, form: 'wide' };
  }
  const left = daysUntilClose(office, ctx);
  return {
    ...tile,
    form: 'split',
    daysLeft: { count: days.figure, words: t('cards:fact.daysToFile', { count: left }) },
  };
}

/**
 * Block 1: the hero. The lead issue, the office and its place and election on the gradient; the
 * three facts a person asks first as tiles over its edge; the holder; and the tiles' sources.
 */
export function presentHero(
  data: Pick<OfficeReadyData, 'office' | 'officeholders'>,
  t: TFunction,
  ctx: CardContext,
  page: OfficePageActions,
): HeroProps {
  const { office, officeholders } = data;
  const featured = office.featuredOfficeholder;
  // The top of the office's canvas says the same things, so its words are read from the same model.
  const model = buildOfficeHeroModel(
    { office, featuredPerson: featured, lastResult: null },
    t,
    ctx,
    {
      stickerAllowed: false,
      photoHrefFor: () => null,
    },
  );
  const place = placeLine(office, t);
  // The election by its kind and date; with none, a line only where the office says why there is none.
  const election =
    office.nextElection !== null ||
    office.filingStatus === 'no_election' ||
    office.filingStatus === 'closed'
      ? model.electionLine
      : null;

  let holder: HeroProps['holder'] = null;
  if (office.openSeat !== null) {
    holder = {
      kind: 'words',
      title: model.holder?.line1 ?? t('cards:holder.openSeat'),
      line: model.holder?.line2 ?? null,
      testID: OFFICE_TEST_IDS.heroHolder,
    };
  } else if (featured !== null) {
    const listed = officeholders.find((each) => each.holder.person.id === featured.id);
    holder =
      listed === undefined
        ? {
            kind: 'words',
            title: featured.name,
            line:
              office.featuredHolderSince === null
                ? t('office:holder.current')
                : t('office:holder.since', { year: office.featuredHolderSince.slice(0, 4) }),
            testID: OFFICE_TEST_IDS.heroHolder,
          }
        : {
            kind: 'person',
            row: presentPersonRow(
              {
                kind: 'holder',
                entry: listed.entry,
                partisan: office.partisan,
                since: listed.holder.since,
                seatLabel: listed.holder.seatLabel,
                testID: OFFICE_TEST_IDS.heroHolder,
              },
              t,
              ctx,
            ),
          };
  }

  const pay = payOf(office);
  // The votes it takes have no proof of their own: they are counted from results, or estimated.
  const votes: DisplayValue = {
    text: office.votesToWin === null ? null : formatNumber(office.votesToWin, ctx.locale),
    about: office.votesToWin !== null && office.votesEstimated === true,
  };
  const payField = office.payKind === 'none' ? 'payKind' : pay.field;
  // One entry per distinct source of the pay and of the deadline, each naming what it stands behind.
  const entries = entriesFor(pageFieldMeta(office), unique([payField, 'filingDeadline']), t, ctx);
  return {
    pill: { label: model.kicker.label, issueId: model.kicker.issueId },
    title: office.title,
    lines: [...(place === null ? [] : [place]), ...(election === null ? [] : [election])],
    illustrationId: model.illustrationId,
    tiles: [
      payTile(office, t, ctx),
      {
        key: 'votes',
        label: t('cards:fact.votesToWin'),
        icon: 'people',
        value: votes,
        valueRole: 'numeral',
        line: null,
      },
      deadlineTile(office, t, ctx),
    ],
    holder,
    sources: sourceRows(entries, 'hero', t, page),
  };
}

// ---------------------------------------------------------------------------------------------------
// Block 2: the standing notices

export type OfficeNotice = NoticeProps & { key: string; testID: string };

export type ActOnField = 'pay' | 'filingFee' | 'signatures' | 'whereToFile' | 'filingDeadline';

/** The act-on values of an office, in the order the minimal notice names them. */
export const ACT_ON_FIELD_ORDER: readonly ActOnField[] = [
  'pay',
  'filingFee',
  'signatures',
  'whereToFile',
  'filingDeadline',
];

function actOnName(field: ActOnField, t: TFunction): string {
  switch (field) {
    case 'pay':
      return t('office:notice.minimalField.pay');
    case 'filingFee':
      return t('office:notice.minimalField.filingFee');
    case 'signatures':
      return t('office:notice.minimalField.signatures');
    case 'whereToFile':
      return t('office:notice.minimalField.whereToFile');
    case 'filingDeadline':
      return t('office:notice.minimalField.filingDeadline');
    default:
      return assertNever(field);
  }
}

/** True when the office has no value for one of its act-on fields. A fee of 0 is known. */
function actOnUnknown(field: ActOnField, office: OfficeDetail): boolean {
  switch (field) {
    case 'pay':
      return office.payAnnualCents === null && office.payAmountCents === null;
    case 'filingFee':
      return office.filingFeeCents === null;
    case 'signatures':
      return office.signaturesRequired === null;
    case 'whereToFile':
      return office.whereToFile === null;
    case 'filingDeadline':
      return office.filingDeadline === null;
    default:
      return assertNever(field);
  }
}

/** The act-on values of an office that are not known, in the order the notice names them. */
export function unknownActOnFields(office: OfficeDetail): ActOnField[] {
  return ACT_ON_FIELD_ORDER.filter((field) => actOnUnknown(field, office));
}

export type MinimalNotice = { kind: 'info'; text: string; testID: 'office.notice-minimal' };

/**
 * The notice of an office with a minimal record: the act-on values not known yet, in one sentence.
 * None for a placeholder, which has its own notice, and none with nothing to name.
 */
export function presentMinimalNotice(office: OfficeDetail, t: TFunction): MinimalNotice | null {
  if (office.completeness !== 'minimal' || office.placeholder) {
    return null;
  }
  const missing = unknownActOnFields(office);
  if (missing.length === 0) {
    return null;
  }
  const fields = formatList(
    missing.map((field) => actOnName(field, t)),
    t,
  );
  return {
    kind: 'info',
    text: t('office:notice.minimal', { fields }),
    testID: `${OFFICE_TEST_IDS.notice}-minimal`,
  };
}

/** The notices that stand under the hero, in their fixed order. */
export function presentNotices(
  office: OfficeDetail,
  t: TFunction,
  onOpenSource: (url: string) => void,
): OfficeNotice[] {
  const notices: OfficeNotice[] = [];
  const idOf = (kind: string): string => `${OFFICE_TEST_IDS.notice}-${kind}`;
  if (office.retiredAt !== null) {
    notices.push({
      key: 'retired',
      kind: 'warning',
      text: t('office:notice.retired'),
      testID: idOf('retired'),
    });
  }
  if (office.placeholder) {
    const { website } = office.jurisdiction;
    notices.push({
      key: 'placeholder',
      kind: 'info',
      text: t('office:notice.placeholder'),
      testID: idOf('placeholder'),
      ...(website === null
        ? {}
        : {
            action: {
              label: t('office:notice.clerk'),
              onPress: () => {
                onOpenSource(website);
              },
              testID: OFFICE_TEST_IDS.noticeClerk,
            },
          }),
    });
  }
  const minimal = presentMinimalNotice(office, t);
  if (minimal !== null) {
    notices.push({ key: 'minimal', ...minimal });
  }
  if (office.filingStatus === 'no_election') {
    notices.push({
      key: 'no-election',
      kind: 'info',
      text: t('office:notice.noElection'),
      testID: idOf('no-election'),
    });
  }
  if (office.filingStatus === 'closed') {
    notices.push({
      key: 'closed',
      kind: 'info',
      text: t('office:notice.closed'),
      testID: idOf('closed'),
    });
  }
  return notices;
}

// ---------------------------------------------------------------------------------------------------
// Block 3: the deal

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

/** The pay and the hours of the deal, as its sentences are built from them (L-deal-line). */
export function dealPayAndHours(office: OfficeDetail): Pick<DealInput, 'pay' | 'hours'> {
  const pay = payOf(office);
  return {
    pay: {
      amountCents: pay.cents,
      period: pay.period,
      kind: office.payKind,
      benefits: office.benefits,
      about: isAbout(pay.cents, pay.proof, null),
    },
    hours: {
      perWeek: office.hoursPerWeek,
      fullTime: office.fullTime,
      about: isAbout(office.hoursPerWeek, office.fieldMeta.hoursPerWeek ?? null, null),
    },
  };
}

/** The name an issue is shown by: its short name, else the name it is stored with, else its id. */
export function issueName(issueId: string, issues: readonly Issue[], t: TFunction): string {
  return (
    issueShortName(issueId, t) ??
    issues.find((issue) => issue.id === issueId)?.name ??
    issueId.replaceAll('-', ' ')
  );
}

/** The office's issues as small chips: display only, or a choice of one in single-issue mode. */
export function presentIssueChips(
  office: OfficeDetail,
  issues: readonly Issue[],
  singleIssue: OfficeReadyData['singleIssue'],
  t: TFunction,
): IssueChipProps[] {
  return office.issueRelevance.map(({ issueId }) => {
    const stored = issues.find((issue) => issue.id === issueId)?.name;
    const chip: IssueChipProps = {
      issueId,
      name: issueName(issueId, issues, t),
      size: 'sm',
      testID: `${OFFICE_TEST_IDS.issue}-${issueId}`,
      ...(stored === undefined ? {} : { label: stored }),
    };
    if (singleIssue === null) {
      return chip;
    }
    return {
      ...chip,
      selected: singleIssue.issueId === issueId,
      onPress: () => {
        singleIssue.onSelect(issueId);
      },
    };
  });
}

// ---------------------------------------------------------------------------------------------------
// Block 4: where it is

export type WhereProps = { map: MiniMapStillProps; membersLine: string | null };

export function presentWhere(
  office: OfficeDetail,
  where: OfficeReadyData['where'],
  t: TFunction,
): WhereProps {
  return {
    map: {
      outline: where.outline,
      placeName: where.district.name,
      ...miniMapText(where.district, t),
      onPress: where.onOpen,
      testID: OFFICE_TEST_IDS.miniMap,
    },
    membersLine: office.electorate === 'members' ? t('office:electorate.members') : null,
  };
}

// ---------------------------------------------------------------------------------------------------
// Block 5: pay and time

export type PayProps = {
  figure:
    { kind: 'unpaid'; text: string; testID: string } | { kind: 'number'; number: BigNumberProps };
  rows: Fact[];
  sources: SourceLinkProps[];
};

/** A sum of money in whole dollars, compact: "$174K". */
function compactMoney(cents: number, t: TFunction, ctx: CardContext): string {
  return t('office:money.compact', {
    amount: formatCompact(roundDiv(cents, CENTS_PER_DOLLAR), ctx.locale, t),
  });
}

/** The pay figure: whole below $100,000, compact from there, so it fits the narrowest measure. */
export function formatPayFigure(cents: number, t: TFunction, ctx: CardContext): string {
  return cents < PAY_COMPACT_FROM_CENTS
    ? formatMoney(cents, ctx.locale)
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

/** The whole sentence a screen reader hears in place of the pay figure and its label. */
function paySentence(period: PayPeriod | null, value: DisplayValue, t: TFunction): string {
  if (value.text === null) {
    return t('office:pay.a11yUnknown');
  }
  const said = { amount: value.text };
  switch (period) {
    case 'year':
      return value.about ? t('office:pay.a11yYear_about', said) : t('office:pay.a11yYear', said);
    case 'month':
      return value.about ? t('office:pay.a11yMonth_about', said) : t('office:pay.a11yMonth', said);
    case 'meeting':
      return value.about
        ? t('office:pay.a11yMeeting_about', said)
        : t('office:pay.a11yMeeting', said);
    case 'day':
      return value.about ? t('office:pay.a11yDay_about', said) : t('office:pay.a11yDay', said);
    case null:
      return value.about ? t('office:pay.a11y_about', said) : t('office:pay.a11y', said);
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

/** Whether the office fits around a job, with when it meets where that is known. */
function fitsText(fits: FitsDayJob, times: readonly MeetingTime[] | null, t: TFunction): string {
  if (times === null || times.length === 0) {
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
  const said = {
    times: formatList(
      times.map((time) => meetingWord(time, t)),
      t,
    ),
  };
  switch (fits) {
    case 'yes':
      return t('office:pay.fitsWith.yes', said);
    case 'likely':
      return t('office:pay.fitsWith.likely', said);
    case 'no':
      return t('office:pay.fitsWith.no', said);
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

/** Pay and time: the pay stated large once, then the facts, then the section's sources. */
export function presentPay(
  office: OfficeDetail,
  t: TFunction,
  ctx: CardContext,
  page: OfficePageActions,
): PayProps {
  const proofs = pageFieldMeta(office);
  const meta = office.fieldMeta;
  const pay = payOf(office);
  const unpaid = office.payKind === 'none';
  const figureId = `${OFFICE_TEST_IDS.field}-payAmountCents`;

  let figure: PayProps['figure'];
  if (unpaid) {
    figure = { kind: 'unpaid', text: t('office:pay.unpaid'), testID: figureId };
  } else {
    const value = toDisplayValue({ value: pay.cents, meta: pay.proof }, (cents) =>
      formatPayFigure(cents, t, ctx),
    );
    figure = {
      kind: 'number',
      number: {
        value,
        label: payPeriodLabel(pay.period, t),
        size: 'hero',
        itemKey: `office:${office.id}:pay`,
        accessibilityLabel: paySentence(pay.period, value, t),
        testID: figureId,
      },
    };
  }

  // The fields whose proofs the section stands on, in the order its rows are drawn.
  const used: string[] = [unpaid ? 'payKind' : pay.field];
  const rows: Fact[] = [];
  const add = (field: string, value: DisplayValue, proofFields: readonly string[]): void => {
    used.push(...proofFields);
    rows.push(
      fact(field, fieldLabel(field, t), value, entriesFor(proofs, proofFields, t, ctx), page),
    );
  };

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
  add(
    'termYears',
    toDisplayValue({ value: office.termYears, meta: meta.termYears ?? null }, (count) =>
      t('office:pay.termValue', { count }),
    ),
    ['termYears'],
  );
  add('benefits', words(benefitsText(office.benefits, t)), ['benefits']);
  // Derived from the hours and the meeting times, whose proofs are its own.
  add(
    'fitsDayJob',
    words(office.fitsDayJob === null ? null : fitsText(office.fitsDayJob, office.meetingTimes, t)),
    ['hoursPerWeek', 'meetingTimes'],
  );
  add(
    'termPayCents',
    toDisplayValue(
      { value: office.termPayCents, meta: weakest(pay.proof, meta.termYears) },
      (cents) => formatMoney(cents, ctx.locale),
    ),
    [pay.field, 'termYears'],
  );
  // Drawn only where it is known: an office with no hours has no rate to show.
  if (office.effectiveHourlyCents !== null) {
    add(
      'effectiveHourlyCents',
      toDisplayValue(
        { value: office.effectiveHourlyCents, meta: weakest(pay.proof, meta.hoursPerWeek) },
        (cents) => t('office:pay.hourlyValue', { amount: formatMoney(cents, ctx.locale) }),
      ),
      [pay.field, 'hoursPerWeek'],
    );
  }
  add('payChangeNote', words(office.payChangeNote), ['payChangeNote']);
  add(
    'termLimitTerms',
    toDisplayValue({ value: office.termLimitTerms, meta: meta.termLimitTerms ?? null }, (count) =>
      t('office:pay.termLimitValue', { count }),
    ),
    ['termLimitTerms'],
  );

  return {
    figure,
    rows,
    sources: sourceRows(entriesFor(proofs, unique(used), t, ctx), 'pay', t, page),
  };
}

// ---------------------------------------------------------------------------------------------------
// Block 6: what it controls

export type PowerRow = {
  key: string;
  title: string;
  /** How far the office decides this; null for a relevance this build has no words for. */
  relevance: string | null;
  description: string;
  tiles: { issueId: string; label: string }[];
  onPress: () => void;
  testID: string;
};

export type ControlsProps = { rows: PowerRow[]; none: string | null };

function relevanceWords(relevance: Power['relevance'], t: TFunction): string | null {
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

/** The sheet entry of one power: its quote and its link. */
function powerSource(power: Power, t: TFunction, ctx: CardContext): SourceEntry {
  const domain = sourceDomain(power.sourceUrl);
  // A power checked at no known time has no date to print: its line names the source alone.
  const line =
    power.checkedAt === null
      ? (domain ?? power.name)
      : sourceLine(
          {
            sourceUrl: power.sourceUrl,
            quote: power.quote,
            confidence: power.confidence,
            checkedAt: power.checkedAt,
            ruleCitation: null,
          },
          t,
          ctx,
        );
  return {
    id: power.powerId,
    covers: power.name,
    line,
    confidence: power.confidence,
    quote: power.quote,
    url: domain === null ? null : power.sourceUrl,
    domain,
  };
}

export function presentControls(
  office: OfficeDetail,
  issues: readonly Issue[],
  t: TFunction,
  ctx: CardContext,
  page: Pick<OfficePageActions, 'openSources'>,
): ControlsProps {
  const rows = office.powers.map((power): PowerRow => {
    const source = powerSource(power, t, ctx);
    return {
      key: power.powerId,
      title: power.name,
      relevance: relevanceWords(power.relevance, t),
      description: power.description,
      tiles: power.issueIds.map((issueId) => ({
        issueId,
        label: issueName(issueId, issues, t),
      })),
      onPress: () => {
        page.openSources(power.name, [source]);
      },
      testID: `${OFFICE_TEST_IDS.power}-${power.powerId}`,
    };
  });
  return { rows, none: rows.length === 0 ? t('office:controls.none') : null };
}

// ---------------------------------------------------------------------------------------------------
// Block 7: the budget

export type BudgetProps = { number: BigNumberProps; sources: SourceLinkProps[] };

export function presentBudget(
  office: OfficeDetail,
  t: TFunction,
  ctx: CardContext,
  page: OfficePageActions,
): BudgetProps {
  const { budget } = office;
  const value = toDisplayValue({ value: budget.cents, meta: budget.meta }, (cents) =>
    formatBudgetFigure(cents, t, ctx),
  );
  let said: string;
  if (value.text === null) {
    said = t('office:budget.a11yUnknown');
  } else {
    said = value.about
      ? t('office:budget.a11y_about', { amount: value.text })
      : t('office:budget.a11y', { amount: value.text });
  }
  return {
    number: {
      value,
      // A year is a name, not a count: it is printed as written.
      label:
        budget.year === null
          ? t('office:budget.labelNoYear')
          : t('office:budget.label', { year: String(budget.year) }),
      size: 'display',
      itemKey: `office:${office.id}:budget`,
      accessibilityLabel: said,
      testID: `${OFFICE_TEST_IDS.field}-budget`,
    },
    sources: sourceRows(entriesFor(pageFieldMeta(office), ['budget'], t, ctx), 'budget', t, page),
  };
}

// ---------------------------------------------------------------------------------------------------
// Blocks 10 and 11: who holds it, and the board

type Holder = OfficeReadyData['officeholders'][number]['holder'];
type HolderRow = { person: PersonRowProps; term: SourceLinkProps | null };
export type HoldersProps = { rows: HolderRow[]; none: string | null };

/** Keep the term attached to the particular seat. A term never comes from the next election. */
function holderTerm(
  holder: Holder,
  t: TFunction,
  ctx: CardContext,
  page: OfficePageActions,
): { date: string; source: SourceLinkProps } | null {
  const { termEnd, fieldMeta } = holder;
  const proof = fieldMeta.termEnd;
  if (
    termEnd === null ||
    proof === undefined ||
    proof.stale ||
    proof.conflict !== null ||
    proof.derived !== undefined ||
    proof.confidence === 'low' ||
    sourceDomain(proof.sourceUrl) === null ||
    (holder.since !== null && termEnd < holder.since)
  )
    return null;
  const date = formatDate(termEnd, ctx.locale, 'medium');
  const label = t('office:holder.termSource', { name: holder.person.name, date });
  const sources = presentSources({ termEnd: proof }, [{ field: 'termEnd', label }], t, ctx);
  const [source] = sources;
  if (source === undefined) return null;
  return {
    date,
    source: {
      confidence: source.confidence,
      text: source.line,
      onPress: () => {
        page.openSources(t('office:holder.termTitle'), sources);
      },
      testID: `${OFFICE_TEST_IDS.sourceLink}-term-${holder.person.id}`,
    },
  };
}

/** Every holder as the same row, in the order sent. */
export function presentHolders(
  office: OfficeDetail,
  officeholders: OfficeReadyData['officeholders'],
  t: TFunction,
  ctx: CardContext,
  page: OfficePageActions,
): HoldersProps {
  const rows = officeholders.map(({ holder, entry }) => {
    const row = presentPersonRow(
      {
        kind: 'holder',
        entry,
        partisan: office.partisan,
        since: holder.since,
        seatLabel: holder.seatLabel,
        testID: `${OFFICE_TEST_IDS.holder}-${holder.person.id}`,
      },
      t,
      ctx,
    );
    const term = holderTerm(holder, t, ctx, page);
    const detail = row.line ?? t('office:holder.current');
    const base =
      holder.seatLabel && holder.since !== null
        ? t('office:holder.seatSince', { seat: holder.seatLabel, since: detail })
        : detail;
    const line = term === null ? base : t('office:holder.term', { holder: base, date: term.date });
    return { person: { ...row, line }, term: term?.source ?? null };
  });
  return { rows, none: rows.length === 0 ? t('office:holder.none') : null };
}

/** The board's seats, its majority and its split by party; null for an office that is no board. */
export function presentBoard(office: OfficeDetail, t: TFunction): Fact[] | null {
  const board = office.boardControl;
  if (board === null) {
    return null;
  }
  const idOf = (part: string): string => `${OFFICE_TEST_IDS.field}-${part}`;
  const { bodySize } = board;
  const rows: Fact[] = [
    {
      key: 'seatsUpNext',
      label: t('office:board.seatsUpLabel'),
      value: toDisplayValue(
        { value: board.seatsUpNext, meta: office.fieldMeta.seatsUpNext ?? null },
        (up) =>
          bodySize === null
            ? t('office:board.seatsUpNoSize', { up })
            : t('office:board.seatsUp', { up, size: bodySize }),
      ),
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
  return rows;
}

// ---------------------------------------------------------------------------------------------------
// Block 12: filing

export type FilingProps = {
  /** A party seat filled at a caucus or a meeting: the sentence in the deadline's place. */
  partySeat: { sentence: string; quote: string | null; source: SourceLinkProps | null } | null;
  /** A party seat chosen on the primary ballot: the line above the deadline. */
  primaryBallotLine: string | null;
  /** Null only for a seat that is not filled by filing. */
  deadline: DeadlineBlockProps | null;
  rows: Fact[];
  sources: SourceLinkProps[];
  steps: { label: string; onPress: () => void; testID: string } | null;
};

function partySeatOf(
  office: OfficeDetail,
  t: TFunction,
  ctx: CardContext,
  page: OfficePageActions,
): FilingProps['partySeat'] {
  let sentence: string;
  switch (office.partySelection) {
    case 'caucus':
      sentence = t('office:partySelection.caucus');
      break;
    case 'party_meeting':
      sentence = t('office:partySelection.partyMeeting');
      break;
    case 'primary_ballot':
    case null:
      return null;
    default:
      return assertNever(office.partySelection);
  }
  const proof = office.fieldMeta.partySelection ?? null;
  const entries = entriesFor(pageFieldMeta(office), ['partySelection'], t, ctx);
  const title = fieldLabel('partySelection', t);
  return {
    sentence,
    quote:
      proof === null || proof.quote === null
        ? null
        : t('common:ui.sources.quote', { quote: proof.quote }),
    source:
      proof === null
        ? null
        : {
            confidence: proof.confidence,
            text: sourceLine(proof, t, ctx),
            onPress: () => {
              page.openSources(title, entries);
            },
            testID: `${OFFICE_TEST_IDS.sourceLink}-filing-1`,
          },
  };
}

/** Filing: the deadline with its four parts, the facts a person acts on, and the way to the steps. */
export function presentFiling(
  office: OfficeDetail,
  t: TFunction,
  ctx: CardContext,
  page: OfficePageActions,
): FilingProps {
  const proofs = pageFieldMeta(office);
  const meta = office.fieldMeta;
  const election = office.nextElectionDetail;
  const partySeat = partySeatOf(office, t, ctx, page);
  const deadlineLabel = fieldLabel('filingDeadline', t);
  const deadlineEntries = entriesFor(proofs, ['filingDeadline'], t, ctx);

  const deadlineIds = {
    itemKey: `office:${office.id}:deadline`,
    testID: `${OFFICE_TEST_IDS.field}-filingDeadline`,
    sourceTestID: `${OFFICE_TEST_IDS.sourceLink}-deadline`,
    onOpenSource: () => {
      page.openSources(deadlineLabel, deadlineEntries);
    },
  };
  let deadline: DeadlineBlockProps | null = null;
  if (partySeat === null) {
    deadline = presentDeadlineBlock(
      election === null
        ? {
            // No election: nothing of the window is known.
            window: {
              opensOn: null,
              closesOn: null,
              closesTime: null,
              zone: office.jurisdiction.timezone,
            },
            proof: null,
            conflict: null,
            ...deadlineIds,
          }
        : { ...deadlineInputOfElection(election, office), ...deadlineIds },
      t,
      ctx,
    );
  }

  const electionDate = office.nextElection?.electionDate ?? null;
  const rows: Fact[] = [
    fact(
      'filingFeeCents',
      fieldLabel('filingFeeCents', t),
      toDisplayValue({ value: office.filingFeeCents, meta: meta.filingFeeCents ?? null }, (cents) =>
        // No fee is a known value, and reads as words.
        cents === 0 ? t('office:filing.noFee') : formatMoney(cents, ctx.locale),
      ),
      entriesFor(proofs, ['filingFeeCents'], t, ctx),
      page,
    ),
    fact(
      'signaturesRequired',
      fieldLabel('signaturesRequired', t),
      toDisplayValue(
        { value: office.signaturesRequired, meta: meta.signaturesRequired ?? null },
        (count) => formatNumber(count, ctx.locale),
      ),
      entriesFor(proofs, ['signaturesRequired'], t, ctx),
      page,
    ),
    fact(
      'whereToFile',
      fieldLabel('whereToFile', t),
      words(office.whereToFile),
      entriesFor(proofs, ['whereToFile'], t, ctx),
      page,
    ),
    fact(
      'electionDate',
      fieldLabel('electionDate', t),
      // A date that stands alone is still a catalog string, so a language can set it its own way.
      words(
        electionDate === null
          ? null
          : t('office:filing.electionDay', {
              date: formatDate(electionDate, ctx.locale, 'weekday'),
            }),
      ),
      entriesFor(proofs, ['electionDate'], t, ctx),
      page,
    ),
    // An estimate of the campaign, not a sourced fact: it reads "about" and opens no source.
    {
      key: 'costToRunCents',
      label: t('office:filing.costToRun'),
      value: toDisplayValue(
        { value: office.effort?.costCents ?? null, meta: null },
        (cents) => formatMoney(cents, ctx.locale),
        true,
      ),
      testID: `${OFFICE_TEST_IDS.field}-costToRunCents`,
    },
  ];

  // The source row of the deadline, or of a party seat's sentence, stands above the rows; a row is
  // drawn here only for another source.
  let shownLink: string | null = null;
  if (deadline?.source != null) {
    shownLink = meta.filingDeadline?.sourceUrl ?? null;
  } else if (partySeat?.source != null) {
    shownLink = meta.partySelection?.sourceUrl ?? null;
  }
  const others = entriesFor(
    proofs,
    ['filingFeeCents', 'signaturesRequired', 'whereToFile'],
    t,
    ctx,
  ).filter((entry) => entry.url === null || entry.url !== shownLink);

  return {
    partySeat,
    primaryBallotLine:
      office.partySelection === 'primary_ballot' ? t('office:partySelection.primaryBallot') : null,
    deadline,
    rows,
    sources: sourceRows(others, 'filing', t, page).map((row, index) =>
      // A party seat's own source row is the section's first.
      partySeat?.source == null
        ? row
        : { ...row, testID: `${OFFICE_TEST_IDS.sourceLink}-filing-${String(index + 2)}` },
    ),
    steps:
      election === null
        ? null
        : {
            label: t('office:filing.steps'),
            onPress: page.openSteps,
            testID: OFFICE_TEST_IDS.stepsOpen,
          },
  };
}

// ---------------------------------------------------------------------------------------------------
// The tracks sheet

export type TrackProps = { key: string; name: string; rows: Fact[]; source: SourceLinkProps };

export type TracksProps = {
  tracks: TrackProps[];
  none: string | null;
  caution: string;
  /** The line that points to Run, last in the sheet in every state. */
  runHint: string;
};

function trackName(track: FilingTrack, election: ElectionView, t: TFunction): string {
  switch (track.track) {
    case 'party_primary':
      // A primary with no party is a top-two or a nonpartisan one.
      return election.party === null
        ? t('office:track.nonpartisan')
        : t('office:track.partyPrimary', { party: partyLabel(election.party, t) });
    case 'nonpartisan':
      return t('office:track.nonpartisan');
    case 'independent':
      return t('office:track.independent');
    case 'write_in':
      return t('office:track.writeIn');
    case 'incumbent':
      return t('office:track.incumbent');
    default:
      return assertNever(track.track);
  }
}

function trackRows(track: FilingTrack, t: TFunction, ctx: CardContext): Fact[] {
  const zone = track.timezone;
  const proof = track.fieldMeta;
  const day = (date: string | null): DisplayValue =>
    words(date === null ? null : t('office:track.day', { date: deadlineDate(date, zone, ctx) }));
  let closes = day(track.closesOn);
  // The closing hour only where a source states one, in the zone it was stated in.
  if (track.closesOn !== null && track.closesTime !== null) {
    closes = words(
      t('office:track.closesAt', {
        date: deadlineDate(track.closesOn, zone, ctx),
        time: formatLocalTime(track.closesTime, zone, t),
      }),
    );
  }
  return [
    { key: 'opensOn', label: t('office:trackField.opensOn'), value: day(track.opensOn) },
    { key: 'closesOn', label: t('office:trackField.closesOn'), value: closes },
    {
      key: 'petitionOpens',
      label: t('office:trackField.petitionOpens'),
      value: day(track.petitionOpens),
    },
    {
      key: 'petitionDue',
      label: t('office:trackField.petitionDue'),
      value: day(track.petitionDue),
    },
    {
      key: 'feeCents',
      label: t('office:trackField.feeCents'),
      value: toDisplayValue({ value: track.feeCents, meta: proof.feeCents ?? null }, (cents) =>
        cents === 0 ? t('office:filing.noFee') : formatMoney(cents, ctx.locale),
      ),
    },
    {
      key: 'signatures',
      label: t('office:trackField.signatures'),
      value: toDisplayValue({ value: track.signatures, meta: proof.signatures ?? null }, (count) =>
        formatNumber(count, ctx.locale),
      ),
    },
    {
      key: 'whereToFile',
      label: t('office:trackField.whereToFile'),
      value: words(track.whereToFile),
    },
  ];
}

/** The filing steps of the next election: each track with its dates, its facts and its source. */
export function presentTracks(
  election: ElectionView | null,
  t: TFunction,
  ctx: CardContext,
  page: Pick<OfficePageActions, 'openSources'>,
): TracksProps {
  const tracks = (election?.tracks ?? []).map((track, index): TrackProps => {
    // `election` is not null where it has a track.
    const name = election === null ? '' : trackName(track, election, t);
    const domain = sourceDomain(track.sourceUrl);
    const line = sourceLine(
      {
        sourceUrl: track.sourceUrl,
        quote: track.quote,
        confidence: track.confidence,
        checkedAt: track.checkedAt,
        // Names the statute where the date is computed from one and no page states it.
        ruleCitation: track.ruleCitation,
      },
      t,
      ctx,
    );
    const entry: SourceEntry = {
      id: track.id,
      covers: name,
      line,
      confidence: track.confidence,
      quote: track.quote,
      url: domain === null ? null : track.sourceUrl,
      domain,
    };
    return {
      key: track.id,
      name,
      rows: trackRows(track, t, ctx),
      source: {
        confidence: track.confidence,
        text: line,
        onPress: () => {
          page.openSources(name, [entry]);
        },
        testID: `${OFFICE_TEST_IDS.sourceLink}-track-${String(index + 1)}`,
      },
    };
  });
  return {
    tracks,
    none: tracks.length === 0 ? t('office:filing.noTracks') : null,
    caution: t('common:confirmBeforeFiling'),
    runHint: t('office:filing.runHint'),
  };
}

// ---------------------------------------------------------------------------------------------------
// Blocks 14 and 15: the sources, and who is running

export type RecordMark = { kind: 'record'; level: NonNullable<OfficeDetail['completeness']> };

/**
 * How complete the office's record is, for the head of the sources section. None for an office
 * loaded before records carried the label.
 */
export function presentRecordMark(office: OfficeDetail): RecordMark | null {
  return office.completeness === null ? null : { kind: 'record', level: office.completeness };
}

/** Every source of the page, one entry per distinct source. */
export function presentPageSources(
  office: OfficeDetail,
  t: TFunction,
  ctx: CardContext,
): SourceEntry[] {
  return entriesFor(pageFieldMeta(office), PAGE_FIELDS, t, ctx);
}

export type RunningProps = {
  /** The number of people who filed or say they are running, for the section's head. */
  count: string;
  /** The people who filed, one row each in the order they were sent; every row has the same id. */
  rows: PersonRowProps[];
  showAll: { label: string; onPress: () => void; testID: string } | null;
  /** The sentence that says nobody has filed; null where somebody has. */
  none: string | null;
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

/** One filed candidate as C-PersonRow props. `menu` is the row's report control, or null for a visitor. */
export function presentCandidateRow(
  item: { candidacy: CandidacyView; entry: PersonEntry },
  t: TFunction,
  ctx: CardContext,
  menu: ReactElement | null,
): PersonRowProps {
  return {
    ...presentPersonRow(
      {
        kind: 'candidate',
        entry: item.entry,
        candidacy: item.candidacy,
        testID: OFFICE_TEST_IDS.candidateRow,
      },
      t,
      ctx,
    ),
    action: menu,
  };
}

/**
 * Block 15: the people who filed, then the people who say they are running. `menuOf` gives a filed
 * candidate's row its report control; without it no row has one.
 */
export function presentRunning(
  candidates: OfficeReadyData['candidates'],
  declaredRunners: OfficeReadyData['declaredRunners'],
  t: TFunction,
  ctx: CardContext,
  menuOf: (candidacy: CandidacyView) => ReactElement | null = () => null,
): RunningProps {
  const count = formatNumber(candidates.total, ctx.locale);
  const { onShowAll } = candidates;
  return {
    count: formatNumber(candidates.total + declaredRunners.total, ctx.locale),
    rows: candidates.entries.map((item) =>
      presentCandidateRow(item, t, ctx, menuOf(item.candidacy)),
    ),
    showAll:
      onShowAll === null
        ? null
        : {
            label: t('office:running.showAll', { count }),
            onPress: onShowAll,
            testID: OFFICE_TEST_IDS.runningShowAll,
          },
    // Filing is what the sentence speaks of: a person who says they are running has not filed.
    none: candidates.total === 0 ? t('office:running.none') : null,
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
    following: actions.following,
    bookmarked: actions.bookmarked,
    onRun: actions.onRun,
    onToggleFollow: actions.onToggleFollow,
    onToggleBookmark: actions.onToggleBookmark,
    itemKey: `office:${office.id}`,
    partTestIDs: {
      run: OFFICE_TEST_IDS.runButton,
      follow: OFFICE_TEST_IDS.followButton,
      bookmark: OFFICE_TEST_IDS.bookmarkButton,
    },
    testID: OFFICE_TEST_IDS.actions,
  };
}

// The sentence of an error code stands with the page's translate function, where the screen
// reaches it without this module.
export { errorSentence } from './use-office-t';

type CardMeter = Omit<MeterProps, 'form' | 'onPress'>;

export type ActionCardProps = {
  /** Set while filing is open: the days left as a numeral, and the sentence that says them. */
  days: { figure: string; label: string } | null;
  /** The closing line; it always names the date its day count is counted to. */
  closingLine: string;
  ease: CardMeter;
  impact: CardMeter;
};

/** Where filing stands for the card: the day count while it is open, and the closing line. */
function closingOf(
  office: OfficeDetail,
  t: TFunction,
  ctx: CardContext,
): Pick<ActionCardProps, 'days' | 'closingLine'> {
  const election = office.nextElectionDetail;
  if (election === null || office.filingStatus === 'no_election') {
    return {
      days: null,
      closingLine: closingLineText({ state: 'none', date: null, time: null }, t),
    };
  }
  const { window } = deadlineInputOfElection(election, office);
  let state: ClosingInput['state'];
  let daysLeft: number | null = null;
  if (window.closesOn === null) {
    state = 'unknown';
  } else if (office.filingStatus === 'closed') {
    state = 'closed';
  } else {
    const stands = filingWindowState(window, ctx.now);
    state = stands.state;
    daysLeft = stands.state === 'open' ? stands.daysLeft : null;
  }
  // A window that is not open yet names the day it opens.
  const date = state === 'not_open' ? window.opensOn : window.closesOn;
  const closingLine = closingLineText(
    {
      state,
      date: date === null ? null : deadlineDate(date, window.zone, ctx),
      time: window.closesTime === null ? null : formatLocalTime(window.closesTime, window.zone, t),
    },
    t,
  );
  return {
    days:
      daysLeft === null
        ? null
        : {
            figure: formatNumber(daysLeft, ctx.locale),
            label: t('office:actionCard.daysLeft', { count: daysLeft }),
          },
    closingLine,
  };
}

/** The days until filing closes, as the day count counts them; 0 where filing is not open. */
function daysUntilClose(office: OfficeDetail, ctx: CardContext): number {
  const election = office.nextElectionDetail;
  if (election === null) {
    return 0;
  }
  const stands = filingWindowState(deadlineInputOfElection(election, office).window, ctx.now);
  return stands.state === 'open' ? stands.daysLeft : 0;
}

/** The ease score from which an office is easier than most, and from which it is average (PC6B-04). */
const EASE_HIGH_FROM = 67;
const EASE_MEDIUM_FROM = 34;
/** Impact is high above this score, and medium from the lower one up to it. */
const IMPACT_HIGH_ABOVE = 50;
const IMPACT_MEDIUM_FROM = 25;

/**
 * What the Ease meter says beside its score, in the words an office card uses: it begins with
 * "about" when the score's confidence is low. Null for an office with no score.
 */
export function presentEasePhrase(office: OfficeDetail, t: TFunction): string | null {
  const { ease, easeConfidence } = office;
  if (ease === null) {
    return null;
  }
  const about = isAbout(
    ease,
    easeConfidence === null ? null : { confidence: easeConfidence },
    null,
  );
  if (ease >= EASE_HIGH_FROM) {
    return about ? t('office:meter.ease.high_about') : t('office:meter.ease.high');
  }
  if (ease >= EASE_MEDIUM_FROM) {
    return about ? t('office:meter.ease.medium_about') : t('office:meter.ease.medium');
  }
  return about ? t('office:meter.ease.low_about') : t('office:meter.ease.low');
}

/**
 * What the Impact meter says beside its score, in the words an office card uses: the level, on the
 * headline issue, or on the one issue the viewer chose. Null for an office with no score, and for
 * an issue this build has no words for.
 */
export function presentImpactPhrase(office: OfficeDetail, t: TFunction): string | null {
  const { impact } = office;
  if (impact === null) {
    return null;
  }
  // In single-issue mode the score is about the issue the viewer chose.
  const issueId =
    office.impactMode === 'single_issue' ? office.impactIssueId : office.headlineIssueId;
  if (issueId === null) {
    return t('office:meter.impact.none');
  }
  const issue = issueShortName(issueId, t);
  if (issue === null) {
    return null;
  }
  if (impact > IMPACT_HIGH_ABOVE) {
    return t('office:meter.impact.high', { issue });
  }
  return impact >= IMPACT_MEDIUM_FROM
    ? t('office:meter.impact.medium', { issue })
    : t('office:meter.impact.low', { issue });
}

/** The action card's day count, closing line and meters, each with its score and its phrase. */
export function presentActionCard(
  office: OfficeDetail,
  t: TFunction,
  ctx: CardContext,
): ActionCardProps {
  return {
    ...closingOf(office, t, ctx),
    ease: {
      name: t('office:meter.easeName'),
      score: office.ease,
      phrase: presentEasePhrase(office, t),
      itemKey: `office:${office.id}:ease`,
      testID: OFFICE_TEST_IDS.actionCardEase,
    },
    impact: {
      name: t('office:meter.impactName'),
      score: office.impact,
      phrase: presentImpactPhrase(office, t),
      itemKey: `office:${office.id}:impact`,
      testID: OFFICE_TEST_IDS.actionCardImpact,
    },
  };
}
