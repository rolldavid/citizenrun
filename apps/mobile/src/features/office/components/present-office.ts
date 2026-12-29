import { buildOfficeHeroModel, illustrationFor, openSeatLines } from '@citizenrun/cards';
import type { CardContext } from '@citizenrun/cards';
import {
  FIELD_REPORT_FIELDS,
  assertNever,
  comingVoteDay,
  comingVoteKind,
  capitalized,
  comingVoteLine,
  contactLinkLabel,
  daysUntil,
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
  localDateTimeIn,
  noDateText,
  officePlace,
  partyLabel,
  payMinimum,
  roundDiv,
  statesTermEnd,
  termHasRun,
  termsSince,
  sentOrNull,
  whereToVoteUrl,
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

import type {
  OfficeLeadFact,
  OfficeMissingItem,
  OfficeReadyData,
  OfficeSectionId,
  OfficeSections,
} from '@/features/office/view-models/office.types';
import { OFFICE_SECTION_ORDER } from '@/features/office/view-models/office-sections';
import { officeComingVotes } from '@/features/office/view-models/office-votes';
import type { PersonEntry } from '@/lib/view-models/common.types';
import { DEPTH_TEST_IDS, officeDepthOf, partyFactsOf, proofOf } from '@/lib/view-models/depth';
import type { HolderDepth, OfficeDepth, PartyFacts, Proof } from '@/lib/view-models/depth.types';
import type { RoleLine } from '@/lib/view-models/over-time.types';
import type { SignUpSubject } from '@/lib/view-models/sign-up.types';
import type { BallotStepView, ObligationView, RunDepth } from '@/lib/view-models/win.types';
import type { ActionRowProps } from '@/ui/components/action-row';
import type { BigNumberProps } from '@/ui/components/big-number';
import type { DeadlineBlockProps } from '@/ui/components/deadline-block';
import { closingLineText } from '@/ui/components/deadline-line';
import type { FactRowProps } from '@/ui/components/fact-row';
import type { FactTileProps } from '@/ui/components/fact-tile';
import type { FieldProofProps } from '@/ui/components/field-proof-sheet';
import type { IssueChipProps } from '@/ui/components/issue-chip';
import type { NoticeProps } from '@/ui/components/notice';
import type { PersonRowProps } from '@/ui/components/person-row';
import type { PillProps } from '@/ui/components/pill';
import type { SourceLinkProps } from '@/ui/components/source-link';
import { toDisplayValue } from '@/ui/display-value';
import type { DisplayValue } from '@/ui/display-value';
import {
  besideName,
  deadlineDate,
  deadlineInputOfElection,
  eligibilityRequirement,
  formatList,
  noAddressWords,
  isFromResult,
  oldListOf,
  issueShortName,
  presentDeadlineBlock,
  presentFactMark,
  presentFieldProof,
  presentNameLine,
  presentNameProof,
  presentOfficeToggles,
  presentPartyProof,
  presentPersonRow,
  presentRoleLine,
  presentRoleProof,
  presentRunSlot,
  presentSources,
  proofDayWords,
  roleLineSource,
  rolesLeftOut,
  sheetDayWords,
  sourceDomain,
  sourceLine,
  staleDayOf,
  withRoleSources,
} from '@/ui/present';
import { COUNTED_DAYS } from '@/ui/present/counted-days';
import type { EligibilityCheck, FieldProofBind, SheetSource, SourceEntry } from '@/ui/present';

import { OFFICE_TEST_IDS } from './office-test-ids';
import type { HolderLine } from './present-holder-sources';

// SCR-office-slug: one presenter per block of the page. Each turns the office into the props its
// block lays out; none reads a clock, a hook or the screen. The depth facts (D-944) are read from
// the page's `depth`, which a presenter works out from the office where it is not given.

/** The blocks of the page a control can scroll to. */
export type OfficeBlockId =
  | 'hero'
  | 'facts'
  | 'notices'
  | 'deal'
  | 'electoral'
  | 'win'
  | 'where'
  | 'pay'
  | 'controls'
  | 'budget'
  | 'results'
  | 'lean'
  | 'holders'
  | 'past'
  | 'contact'
  | 'links'
  | 'board'
  | 'filing'
  | 'effort'
  | 'sources'
  | 'lastBallot'
  | 'running'
  | 'campaigns'
  | 'outside'
  | 'seatMoney'
  | 'posts'
  | 'still';

/** What a block can open or move on the page. */
export type OfficePageActions = {
  openSources: (title: string, sources: readonly SheetSource[]) => void;
  /** Opens the page's one field proof sheet on the footing of a value (C-FieldProofSheet). */
  openProof: (proof: FieldProofProps) => void;
  /**
   * What a proof is bound to on this page: how it closes, and how a mistake in it is reported. The
   * report opens on `field`, or on the office as a whole where the field is not one a report names.
   */
  proofBind: (field: FieldReportField | null) => FieldProofBind;
  openSteps: () => void;
  openReport: () => void;
  scrollToBlock: (id: OfficeBlockId) => void;
  /** "Tell us a source": the report, or for a visitor sign-in and back; null while neither can be sent. */
  tellSource: (() => void) | null;
};

/** The one caption a value carries: how it was worked out, that its sources differ, or its age. */
type FactMark = NonNullable<FactTileProps['mark']>;

/**
 * A fact row with the key it is listed by. With a `proof` the tile opens the value's footing, and
 * `mark` is the one caption under a value that is worked out, disputed or past its target (D-945).
 */
export type Fact = FactRowProps & {
  key: string;
  /** The caption of a value with no mark. */
  line?: string | null;
  mark?: FactMark | null;
  proof?: FieldProofProps | null;
};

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
  'payMaxCents',
  'payMinCents',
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
    case 'endedOn':
      return t('office:field.endedOn');
    case 'successor':
      return t('office:field.successor');
    case 'noDate':
      return t('office:field.noDate');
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
    case 'payMaxCents':
      return t('office:field.payMaxCents');
    case 'payMinCents':
      return t('office:field.payMinCents');
    case 'party':
      return t('office:field.party');
    case 'holder':
      return t('office:field.holder');
    case 'electoral':
      return t('office:field.electoral');
    case 'power':
      return t('office:field.power');
    default:
      return field;
  }
}

/** The name of a field a report can be about (L-field-report-fields). */
export function reportFieldLabel(field: FieldReportField, t: TFunction): string {
  switch (field) {
    case 'wrong_person':
      return t('office:report.wrongPerson');
    case 'no_longer_in_office':
      return t('office:report.noLongerInOffice');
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
 * Every proof of the page, by field: the office's own, the budget's and that of the day of the next
 * vote. A value that is not known has no entry, nor has a legal minimum the page does not show.
 */
export function pageFieldMeta(office: OfficeDetail, now: Date): Proofs {
  const { budget } = office;
  const electionDate = officeComingVotes(office, now)[0]?.election.electionDateMeta ?? null;
  const { payMinCents, ...own } = office.fieldMeta;
  return {
    ...own,
    ...(payMinCents === undefined || payMinimum(office) === null ? {} : { payMinCents }),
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

/**
 * One row for several sources: as sure as the least sure of them, so no weak source hides behind a
 * strong one. It opens the sheet that lists them all. A single source keeps its own line.
 */
function combinedSource(
  entries: readonly SourceEntry[],
  part: string,
  t: TFunction,
  page: OfficePageActions,
): SourceLinkProps | null {
  const [first] = entries;
  if (first === undefined) {
    return null;
  }
  const least = entries.reduce((weak, entry) =>
    CONFIDENCE_ORDER[entry.confidence] < CONFIDENCE_ORDER[weak.confidence] ? entry : weak,
  );
  const view = t('office:sources.view', { count: entries.length });
  return {
    confidence: least.confidence,
    text:
      entries.length === 1
        ? first.line
        : entries.some((entry) => entry.stale === true)
          ? t('common:source.withNote', { note: t('common:proof.someStale'), line: view })
          : view,
    onPress: () => {
      page.openSources(t('office:sources.title'), entries);
    },
    testID: `${OFFICE_TEST_IDS.sourceLink}-${part}`,
  };
}

/** The one source row of a section; none where nothing in it has a source. */
function sectionSource(
  entries: readonly SourceEntry[],
  part: string,
  t: TFunction,
  page: OfficePageActions,
): SourceLinkProps[] {
  const row = combinedSource(entries, part, t, page);
  return row === null ? [] : [row];
}

/** What a value with a proof of its own carries: its one caption, its footing, and the way to it. */
type Footing = { mark: FactMark | null; proof: FieldProofProps; onPress: () => void };

/** The field a report names for a field of the page (L-field-report-fields); null for any other. */
function reportFieldOf(field: string): FieldReportField | null {
  const stored = field.replaceAll(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);
  return FIELD_REPORT_FIELDS.find((each) => each === stored) ?? null;
}

/** A value as it is said: "about" before an estimate. Null for a value nobody knows. */
function saidOf(value: DisplayValue, t: TFunction): string | null {
  if (value.text === null) {
    return null;
  }
  return value.about ? t('common:aboutValue', { value: value.text }) : value.text;
}

/**
 * How a disagreeing source's value is worded where the value is a number: as the page words its
 * own. A value that is not a whole number is printed as sent.
 */
function claimAs(format: (value: number) => string): (sent: string | null) => string | null {
  return (sent) => (sent !== null && /^\d+$/u.test(sent) ? format(Number(sent)) : sent);
}

/**
 * The footing of a value with a proof of its own (D-943 item 5): the caption under it and the
 * sheet one tap away. Null for a value nobody knows and for one with no proof. `claim` words what
 * a disagreeing source says where the value is stored as a number.
 */
function footingOf(
  field: string,
  label: string,
  shown: string | null,
  proof: Proof | null | undefined,
  t: TFunction,
  ctx: CardContext,
  page: Pick<OfficePageActions, 'openProof' | 'proofBind'>,
  claim?: (sent: string | null) => string | null,
): Footing | null {
  if (shown === null || proof === null || proof === undefined) {
    return null;
  }
  const bind = page.proofBind(reportFieldOf(field));
  const sheet =
    claim === undefined
      ? presentFieldProof(label, shown, proof, t, ctx, bind)
      : presentFieldProof(
          label,
          shown,
          proof,
          t,
          ctx,
          bind,
          (sent) => claim(sent) ?? t('common:notKnownYet'),
        );
  return {
    mark: presentFactMark(proof, t, ctx),
    proof: sheet,
    onPress: () => {
      page.openProof(sheet);
    },
  };
}

/**
 * A fact whose value is a source's own words, as a tile holds it: from a capital, and the first
 * sentence alone where the footing it opens has them all. Beside a mark, which takes the caption's
 * place, and with no footing to hold the rest, the words stand whole.
 */
function inBrief(row: Fact, t: TFunction): Fact {
  const { text } = row.value;
  if (text === null) {
    return row;
  }
  const whole = capitalized(text);
  const first = firstSentence(whole);
  const cut = first !== whole && row.proof != null && row.mark == null;
  return cut
    ? { ...row, value: words(first), line: t('office:filing.readRest') }
    : { ...row, value: words(whole) };
}

/** A source's own words with a capital at their start; null where there are none. */
function wordsOfSource(text: string | null): DisplayValue {
  return words(text === null ? null : capitalized(text));
}

/**
 * A fact row of the page. A known value with a proof of its own opens that proof; one that stands
 * on several opens the sheet that lists them.
 */
function fact(
  field: string,
  label: string,
  value: DisplayValue,
  sources: readonly SourceEntry[],
  page: OfficePageActions,
  footing: Footing | null = null,
): Fact {
  const row = { key: field, label, value, testID: `${OFFICE_TEST_IDS.field}-${field}` };
  if (footing !== null) {
    return { ...row, ...footing };
  }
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

/**
 * The footing of something that carries a link and a day but no proof of its own: a power, a past
 * result. One source, with its quote where it has one; the confidence only where it is sent.
 */
export function plainProof(
  input: {
    label: string;
    value: string;
    sourceUrl: string | null;
    quote: string | null;
    checkedAt: string | null;
    confidence: Confidence | null;
    /** The answer says that the source is known and its address kept back. */
    sourceWithheld?: boolean;
    /** Whose site the source is where its address is not sent, `example.gov`. */
    publisher?: string | null;
  },
  t: TFunction,
  ctx: CardContext,
  bind: FieldProofBind,
): FieldProofProps {
  const host = sourceDomain(input.sourceUrl);
  return {
    label: input.label,
    value: input.value,
    sources: [
      {
        publisher: host ?? input.publisher ?? noAddressWords(input.sourceWithheld === true, t),
        url: host === null ? null : input.sourceUrl,
        quote: input.quote,
        checked:
          input.checkedAt === null
            ? t('office:sources.checkedNotKnown')
            : sheetDayWords([input.checkedAt], false, t, ctx),
        value: null,
      },
    ],
    confidence: input.confidence === null ? null : confidenceWords(input.confidence, t),
    ...(input.confidence === null ? {} : { confidenceLevel: input.confidence }),
    cadence: null,
    derived: null,
    ruleCitation: null,
    disputed: null,
    stale: null,
    ...bind,
  };
}

function confidenceWords(confidence: Confidence, t: TFunction): string {
  switch (confidence) {
    case 'high':
      return t('common:ui.confidence.high');
    case 'medium':
      return t('common:ui.confidence.medium');
    case 'low':
      return t('common:ui.confidence.low');
    default:
      return assertNever(confidence);
  }
}

/** Whether a fact has a value to draw. */
export function isKnown(row: Fact): boolean {
  return row.value.text !== null;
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
  /** The two strongest facts the office has, one where it has one, and none where it has none. */
  leads: HeroTile[];
  /** The filing deadline as a tile; null where no date is known. */
  deadline: HeroTile | null;
  /**
   * An open seat and why it is open, or the holder where "Who holds it" does not list them; null
   * where that section names the holder, which it does once for the page.
   */
  holder: { title: string; line: string | null; testID: string } | null;
  /** The one row for the sources these facts stand on, as sure as the least sure of them; null with none. */
  source: SourceLinkProps | null;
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

/** The office as the sign-up prompt shows it: its title, its place and the day filing closes. */
export function presentSignUpSubject(
  office: OfficeDetail,
  t: TFunction,
  ctx: CardContext,
): SignUpSubject {
  const place = placeLine(office, t);
  const election = office.nextElectionDetail;
  const window = election === null ? null : deadlineInputOfElection(election, office).window;
  const closes =
    window === null || window.closesOn === null || office.filingStatus !== 'open'
      ? null
      : t('common:ui.closingPart.closes', {
          date: deadlineDate(window.closesOn, window.zone, ctx),
        });
  return {
    kind: 'office',
    title: office.title,
    detail:
      place !== null && closes !== null ? t('office:lead.placeAndDate', { place, closes }) : place,
    illustration: illustrationFor(office.officeTypeId),
  };
}

/**
 * The pay tile, and its label where a mark takes the caption's place (`marked`): the amount with its period under it, or the word for an unpaid office. Where only
 * the most the law allows is known, that figure with "up to" before it: never as the pay (D-317).
 */
function payTile(
  office: OfficeDetail,
  depth: OfficeDepth,
  t: TFunction,
  ctx: CardContext,
): { tile: HeroTile; marked: string } {
  const tile = { key: 'pay', label: t('cards:fact.pay'), icon: 'coins', form: 'lead' } as const;
  if (office.payKind === 'none') {
    return {
      tile: { ...tile, value: words(t('office:pay.unpaid')), valueRole: 'heading', line: null },
      marked: tile.label,
    };
  }
  const pay = payOf(office);
  const max = payMaxOf(depth);
  if (pay.cents === null && max !== null) {
    const line = payMaxCaption(max.period, t);
    return {
      tile: {
        ...tile,
        value: { text: formatPayFigure(max.cents, t, ctx), about: false },
        valueRole: 'numeral',
        qualifier: 'upTo',
        line,
      },
      marked: max.period === null ? line : t('office:lead.payPeriod', { period: line }),
    };
  }
  const value = toDisplayValue({ value: pay.cents, meta: pay.proof }, (cents) =>
    formatPayFigure(cents, t, ctx),
  );
  const line = payCaption(office, pay.period, t);
  return {
    tile: { ...tile, value, valueRole: 'numeral', line },
    marked: line === null ? tile.label : t('office:lead.payPeriod', { period: line }),
  };
}

/**
 * The pay tile with the footing of the pay: it opens it, and where the footing has a caption that
 * takes the place of the tile's own, what that said is over the figure.
 */
function withPayFooting(
  { tile, marked }: { tile: HeroTile; marked: string },
  figure: PayFigure | null,
): HeroTile {
  const footing = figure === null ? null : figure.kind === 'limit' ? figure.tile : figure;
  const mark = footing?.mark ?? null;
  return {
    ...tile,
    label: mark === null ? tile.label : marked,
    mark,
    proof: footing?.proof ?? null,
    ...(footing?.onPress === undefined ? {} : { onPress: footing.onPress }),
    testID: `${OFFICE_TEST_IDS.field}-payAmountCents`,
  };
}

/** What stands under the most the law allows: that it is no more than that, and its period. */
function payMaxCaption(period: PayPeriod | null, t: TFunction): string {
  return period === null
    ? t('office:pay.upToCaptionNoPeriod')
    : t('office:pay.upToCaption', { period: payPeriodLabel(period, t) });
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

/** The votes it takes: electoral votes of how many, or the count with where it comes from. */
function votesTile(
  office: OfficeDetail,
  depth: OfficeDepth,
  t: TFunction,
  ctx: CardContext,
  onOpenVotes: (() => void) | null,
): HeroTile {
  const tile = {
    key: 'votes',
    icon: 'people',
    valueRole: 'numeral',
    form: 'lead',
    testID: OFFICE_TEST_IDS.heroVotes,
    ...(onOpenVotes === null ? {} : { onPress: onOpenVotes }),
  } as const;
  const { electoral } = depth;
  // An office won by electoral votes states them, never a count of votes cast (D-943).
  if (electoral !== null) {
    return {
      ...tile,
      label: fieldLabel('electoral', t),
      value: words(formatNumber(electoral.votesToWin, ctx.locale)),
      line: t('office:electoral.ofTotalShort', {
        total: formatNumber(electoral.total, ctx.locale),
      }),
    };
  }
  const about = office.votesEstimated === true;
  let line: string | null = null;
  if (about) {
    line = t('office:lead.votesEstimated');
  } else if (office.results.length > 0) {
    line = t('office:lead.votesFromResult');
  }
  return {
    ...tile,
    label: t('cards:fact.votesToWin'),
    value: {
      text: office.votesToWin === null ? null : formatNumber(office.votesToWin, ctx.locale),
      about,
    },
    line,
  };
}

/**
 * The source under a lead tile, with the day first: a tile is half a phone wide, and a site's name
 * too long for the line then takes the next one whole.
 */
function checkedLine(
  proof: Parameters<typeof sourceLine>[0],
  t: TFunction,
  ctx: CardContext,
): string {
  const domain = sourceDomain(proof.sourceUrl);
  if (domain === null) {
    return sourceLine(proof, t, ctx);
  }
  return t('office:lead.checked', { day: proofDayWords(proof, t, ctx), domain });
}

/** The term or the hours, with the source each stands on under it. It opens that source. */
function factTile(
  office: OfficeDetail,
  depth: OfficeDepth,
  key: 'term' | 'hours',
  t: TFunction,
  ctx: CardContext,
  page: OfficePageActions,
): HeroTile {
  const meta = office.fieldMeta;
  let field: 'termYears' | 'fullTime' | 'hoursPerWeek' = 'termYears';
  if (key === 'hours') {
    field = office.fullTime === true ? 'fullTime' : 'hoursPerWeek';
  }
  const proof = meta[field] ?? null;
  let value: DisplayValue;
  if (field === 'fullTime') {
    value = words(t('office:pay.fullTime'));
  } else if (field === 'termYears') {
    value = toDisplayValue({ value: office.termYears, meta: proof }, (count) =>
      t('office:pay.termValue', { count }),
    );
  } else {
    value = toDisplayValue({ value: office.hoursPerWeek, meta: proof }, (count) =>
      t('office:pay.hoursValue', { count }),
    );
  }
  const name = key === 'term' ? 'termYears' : 'hoursPerWeek';
  const label = fieldLabel(name, t);
  const footing = footingOf(field, label, saidOf(value, t), depth.proofs[field], t, ctx, page);
  return {
    key,
    label,
    icon: key === 'term' ? 'calendar' : 'clock',
    value,
    valueRole: 'numeral',
    line: proof === null ? null : checkedLine(proof, t, ctx),
    form: 'lead',
    testID: `${OFFICE_TEST_IDS.field}-${name}`,
    ...(footing ?? {}),
  };
}

function leadTile(
  fact: OfficeLeadFact,
  office: OfficeDetail,
  depth: OfficeDepth,
  t: TFunction,
  ctx: CardContext,
  page: OfficePageActions,
  onOpenVotes: (() => void) | null,
): HeroTile {
  switch (fact) {
    case 'pay':
      return withPayFooting(
        payTile(office, depth, t, ctx),
        presentPay(office, t, ctx, page, depth).figure,
      );
    case 'votes':
      return votesTile(office, depth, t, ctx, onOpenVotes);
    case 'term':
    case 'hours':
      return factTile(office, depth, fact, t, ctx, page);
    default:
      return assertNever(fact);
  }
}

/**
 * The deadline tile: the closing date with the days left while filing is open and the reminder to
 * confirm it, or in words when filing opens or that it has closed. It leads to the filing section,
 * which has the hour and the source. Null where no date is known: that section says so.
 */
function deadlineTile(
  office: OfficeDetail,
  t: TFunction,
  ctx: CardContext,
  page: OfficePageActions,
): HeroTile | null {
  const { days, closesOn, closingLine } = closingOf(office, t, ctx);
  const election = office.nextElectionDetail;
  if (election === null || office.filingStatus === 'no_election' || closingLine === null) {
    return null;
  }
  const { window } = deadlineInputOfElection(election, office);
  if (window.closesOn === null) {
    return null;
  }
  const tile = {
    key: 'deadline',
    label: fieldLabel('filingDeadline', t),
    icon: 'calendar',
    // A date is never an estimate: it is printed as its source gives it. A date that stands alone
    // is still a catalog string, so a language can set it its own way.
    value: words(t('office:track.day', { date: deadlineDate(window.closesOn, window.zone, ctx) })),
    valueRole: 'numeral',
    // The date is over it: the line says only what the date does not.
    line: closesOn === null ? closingLine : t('common:confirmBeforeFiling'),
    onPress: (): void => {
      page.scrollToBlock('filing');
    },
    // The count follows the clock: the id is what a journey's screenshot masks.
    testID: OFFICE_TEST_IDS.heroDeadlineLive,
  } as const;
  return days === null
    ? { ...tile, form: 'wide' }
    : { ...tile, form: 'split', daysLeft: { count: days.count, words: days.words } };
}

/**
 * Block 1: the hero. The lead issue, the office and its place and election on the gradient; then the
 * two strongest facts the page holds as tiles over its edge, the deadline, an open seat, and the one
 * row for the sources the two facts stand on. Each is said here and nowhere else on the page, and
 * each opens what explains it.
 */
/** The line with its last two words on one line, so that none stands alone under it. */
const withLastWordsTogether = (line: string): string => line.replace(/ (?=\S+$)/, '\u00a0');

export function presentHero(
  data: Pick<OfficeReadyData, 'office' | 'officeholders'> & {
    depth?: OfficeDepth;
    sections: Pick<OfficeSections, 'lead'>;
  },
  t: TFunction,
  ctx: CardContext,
  page: OfficePageActions,
  /** What the votes tile opens: what winning takes; null on a page that has nothing on it. */
  onOpenVotes: (() => void) | null = null,
): HeroProps {
  const { office, officeholders } = data;
  const depth = data.depth ?? officeDepthOf(office);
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
  // The next vote by its kind and day, also once filing has closed; with none, a line only where the
  // office says why there is none: a seat filled at a meeting of the party has no election day to know.
  const [vote] = officeComingVotes(office, ctx.now);
  const election =
    vote !== undefined
      ? comingVoteLine(vote, t, ctx.locale, 'medium')
      : (office.filingStatus === 'no_election' && filledAt(office) === null) ||
          office.filingStatus === 'closed'
        ? withLastWordsTogether(noDateText(office, t, ctx.locale)?.line ?? model.electionLine)
        : null;

  let holder: HeroProps['holder'] = null;
  if (office.openSeat !== null) {
    const { line1, line2 } = openSeatLines(office.openSeat, t, 'hero');
    holder = { title: line1, line: line2, testID: OFFICE_TEST_IDS.heroHolder };
  } else if (
    featured !== null &&
    !officeholders.some((each) => each.holder.person.id === featured.id)
  ) {
    holder = {
      title: featured.name,
      line: featuredLine(office, t, ctx),
      testID: OFFICE_TEST_IDS.heroHolder,
    };
  }

  const { lead } = data.sections;
  const deadline = deadlineTile(office, t, ctx, page);
  const fields: string[] = [];
  if (lead.includes('pay')) {
    const pay = payOf(office);
    if (office.payKind === 'none') {
      fields.push('payKind');
    } else {
      fields.push(pay.cents === null ? 'payMaxCents' : pay.field);
    }
  }
  if (lead.includes('term')) {
    fields.push('termYears');
  }
  if (lead.includes('hours')) {
    fields.push(office.fullTime === true ? 'fullTime' : 'hoursPerWeek');
  }
  // One entry per distinct source, each naming what it stands behind.
  const entries = entriesFor(pageFieldMeta(office, ctx.now), unique(fields), t, ctx);
  return {
    pill: { label: model.kicker.label, issueId: model.kicker.issueId },
    title: office.title,
    lines: [...(place === null ? [] : [place]), ...(election === null ? [] : [election])],
    illustrationId: model.illustrationId,
    leads: lead.map((fact) => leadTile(fact, office, depth, t, ctx, page, onOpenVotes)),
    deadline,
    holder,
    source: combinedSource(entries, 'hero-1', t, page),
  };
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
  source: SourceLinkProps | null;
};

/**
 * The first notice of an office whose government has ended (D-1111): the last day, the successor
 * where a source gives one, and where both were read. Null for every other office.
 */
export function presentEndedNotice(
  office: OfficeDetail,
  t: TFunction,
  ctx: CardContext,
  page: OfficePageActions,
): EndedNotice | null {
  const ended = sentOrNull(office.ended);
  if (ended === null) {
    return null;
  }
  const { successor, fieldMeta } = ended;
  const proofs: Proofs = {
    ...(fieldMeta.on === undefined ? {} : { endedOn: fieldMeta.on }),
    ...(fieldMeta.successor === undefined ? {} : { successor: fieldMeta.successor }),
  };
  const source = combinedSource(
    entriesFor(proofs, ['endedOn', 'successor'], t, ctx),
    'hero-1',
    t,
    page,
  );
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
    source: source === null ? null : { ...source, testID: `${OFFICE_TEST_IDS.sourceLink}-ended` },
  };
}

/** The notice that says why the next election has no date. */
export const NO_DATE_NOTICE = 'no-election';

/** The law or the source behind the reason that notice gives; null where it gives none. */
export function presentNoDateSource(
  office: OfficeDetail,
  t: TFunction,
  ctx: CardContext,
  page: OfficePageActions,
): SourceLinkProps | null {
  return noDateText(office, t, ctx.locale) === null
    ? null
    : combinedSource(entriesFor(office.fieldMeta, ['noDate'], t, ctx), 'no-date', t, page);
}

/**
 * The notices that stand under the hero, in their fixed order. A party's precinct seat says last
 * who elects it (D-942 O-F). An office whose government has ended has none of them: its own notice
 * says all of it.
 */
export function presentNotices(
  office: OfficeDetail,
  t: TFunction,
  onOpenSource: (url: string) => void,
  partySeat: OfficeDepth['partySeat'] = officeDepthOf(office).partySeat,
  locale = 'en',
): OfficeNotice[] {
  const notices: OfficeNotice[] = [];
  if (sentOrNull(office.endedOn) !== null) {
    return notices;
  }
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
  // Of an office that is no longer listed no date is looked for, a seat filled at a caucus or a
  // meeting has none to look for, and where none of the details are known the day is one of them.
  if (
    office.filingStatus === 'no_election' &&
    office.retiredAt === null &&
    !office.placeholder &&
    filledAt(office) === null
  ) {
    notices.push({
      key: NO_DATE_NOTICE,
      kind: 'info',
      text: noDateText(office, t, locale)?.sentence ?? t('office:notice.noElection'),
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

/** The most the law allows the office to be paid, where that is known (D-942 O-C). */
export function payMaxOf(
  depth: OfficeDepth,
): { cents: number; period: PayPeriod | null; proof: Proof | null } | null {
  const { max, maxPeriod } = depth.pay;
  return max.value === null ? null : { cents: max.value, period: maxPeriod, proof: max.proof };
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

/** The line of an office only the members of a body vote for; null for every other. */
export function presentMembersLine(
  office: Pick<OfficeDetail, 'electorate'>,
  t: TFunction,
): string | null {
  return office.electorate === 'members' ? t('office:electorate.members') : null;
}

// ---------------------------------------------------------------------------------------------------
// Block 5: pay and time

/** What a wash panel carries besides its figure: its one caption and the footing it opens. */
type PanelFooting = { mark: FactMark | null; proof: FieldProofProps | null; onPress?: () => void };

/**
 * The pay of the section, stated large once on the wash: the figure, the word for an unpaid
 * office, or, where only the most or the least the law allows is known, that figure as a wash tile
 * with "up to" or "at least" before it. Each opens its footing where it has one.
 */
export type PayFigure =
  | ({ kind: 'unpaid'; text: string; testID: string } & PanelFooting)
  | ({ kind: 'number'; number: BigNumberProps & { testID: string } } & PanelFooting)
  | {
      kind: 'limit';
      tile: FactTileProps & { testID: string };
      /** The law's own words, under the least it allows; null under a maximum. */
      law: string | null;
    };

export type PayProps = {
  /** Null where neither the pay nor a legal limit of it is known. */
  figure: PayFigure | null;
  /** The facts that are known; one nobody knows is named under them and never drawn. */
  rows: Fact[];
  sources: SourceLinkProps[];
};

/** A sum of money in whole dollars, compact: "$174K". */
function compactMoney(cents: number, t: TFunction, ctx: CardContext): string {
  return t('office:money.compact', {
    amount: formatCompact(roundDiv(cents, CENTS_PER_DOLLAR), ctx.locale, t),
  });
}

/**
 * An estimate as it is said after "about": whole below a hundred, and to a half of its third figure
 * from there, so 1,151 hours read as 1,150. A count that is known is never rounded.
 */
export function roundEstimate(count: number): number {
  const PLAIN_BELOW = 100;
  if (count < PLAIN_BELOW) {
    return Math.round(count);
  }
  const step = 5 * 10 ** (Math.floor(Math.log10(count)) - 2);
  return Math.round(count / step) * step;
}

/** A sum nobody has counted, in whole dollars: "$6,950". */
export function formatEstimate(cents: number, ctx: CardContext): string {
  return formatMoney(roundEstimate(cents / CENTS_PER_DOLLAR) * CENTS_PER_DOLLAR, ctx.locale);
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

/** The whole sentence a screen reader hears in place of the pay figure and its label. */
function paySentence(period: PayPeriod | null, value: DisplayValue, t: TFunction): string {
  const said = { amount: value.text ?? '' };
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
 * Pay and time: the pay stated large once, then the facts, then the section's sources. Where only
 * the most the law allows is known the figure is that, with "up to" before it (D-317), and where
 * only the least is, that with "at least" and the law's words (D-1111); where the pay and its
 * maximum are known the maximum is a plain tile. Every value with a proof of its own opens it. What
 * one of the page's first tiles says (`lead`) is not said again.
 */
export function presentPay(
  office: OfficeDetail,
  t: TFunction,
  ctx: CardContext,
  page: OfficePageActions,
  depth: OfficeDepth = officeDepthOf(office),
  lead: readonly OfficeLeadFact[] = [],
): PayProps {
  const proofs = pageFieldMeta(office, ctx.now);
  const meta = office.fieldMeta;
  const pay = payOf(office);
  const max = payMaxOf(depth);
  const min = payMinimum(office);
  const unpaid = office.payKind === 'none';
  const figureId = `${OFFICE_TEST_IDS.field}-payAmountCents`;
  const payLabel = t('office:pay.label');
  const money = claimAs((cents) => formatMoney(cents, ctx.locale));

  /** A panel's caption and footing, from the footing of its value. */
  const panel = (footing: Footing | null): PanelFooting => ({
    mark: footing?.mark ?? null,
    proof: footing?.proof ?? null,
    ...(footing === null ? {} : { onPress: footing.onPress }),
  });

  let figure: PayFigure | null;
  /** The field whose proof stands behind the figure. */
  let figureField: string;
  if (unpaid) {
    figureField = 'payKind';
    const text = t('office:pay.unpaid');
    figure = {
      kind: 'unpaid',
      text,
      testID: figureId,
      ...panel(footingOf('payKind', payLabel, text, depth.proofs['payKind'], t, ctx, page)),
    };
  } else if (pay.cents === null && max !== null) {
    figureField = 'payMaxCents';
    const footing = footingOf(
      'payMaxCents',
      payLabel,
      t('common:qualifier.upToValue', {
        value: amountWithPeriod(max.cents, max.period, t, ctx),
      }),
      max.proof,
      t,
      ctx,
      page,
      money,
    );
    const mark = footing?.mark ?? null;
    figure = {
      kind: 'limit',
      law: null,
      tile: {
        // The caption names the period; where a mark takes the caption's place, the label does.
        label: mark === null || max.period === null ? payLabel : payPeriodLabel(max.period, t),
        value: { text: formatPayFigure(max.cents, t, ctx), about: false },
        valueRole: 'numeral',
        form: 'wash',
        qualifier: 'upTo',
        line: payMaxCaption(max.period, t),
        mark,
        proof: footing?.proof ?? null,
        ...(footing === null ? {} : { onPress: footing.onPress }),
        testID: figureId,
      },
    };
  } else if (min !== null) {
    figureField = 'payMinCents';
    const period = payPeriodLabel(min.period, t);
    const footing = footingOf(
      'payMinCents',
      fieldLabel('payMinCents', t),
      t('common:qualifier.atLeastValue', {
        value: amountWithPeriod(min.cents, min.period, t, ctx),
      }),
      depth.proofs['payMinCents'],
      t,
      ctx,
      page,
      money,
    );
    const mark = footing?.mark ?? null;
    figure = {
      kind: 'limit',
      law: meta.payMinCents?.quote ?? null,
      tile: {
        label: mark === null ? payLabel : period,
        value: { text: formatPayFigure(min.cents, t, ctx), about: false },
        valueRole: 'numeral',
        form: 'wash',
        qualifier: 'atLeast',
        line: t('office:pay.atLeastCaption', { period }),
        mark,
        proof: footing?.proof ?? null,
        ...(footing === null ? {} : { onPress: footing.onPress }),
        testID: `${OFFICE_TEST_IDS.field}-payMinCents`,
      },
    };
  } else {
    figureField = pay.field;
    const value = toDisplayValue({ value: pay.cents, meta: pay.proof }, (cents) =>
      formatPayFigure(cents, t, ctx),
    );
    const sentence = paySentence(pay.period, value, t);
    figure =
      value.text === null
        ? null
        : {
            kind: 'number',
            number: {
              value,
              label: payPeriodLabel(pay.period, t),
              size: 'hero',
              itemKey: `office:${office.id}:pay`,
              accessibilityLabel: sentence,
              testID: figureId,
            },
            // The footing states the pay as the sentence a screen reader hears.
            ...panel(
              footingOf(
                pay.field,
                payLabel,
                sentence,
                depth.proofs[pay.field],
                t,
                ctx,
                page,
                money,
              ),
            ),
          };
  }

  // The fields whose proofs the section stands on, in the order its rows are drawn.
  // The least the law allows is no pay, so no first tile says it.
  const saidFirst = lead.includes('pay') && figureField !== 'payMinCents';
  const used: string[] = saidFirst ? [] : [figureField];
  const rows: Fact[] = [];
  const add = (
    field: string,
    value: DisplayValue,
    proofFields: readonly string[],
    claim?: (sent: string | null) => string | null,
    label: string = fieldLabel(field, t),
  ): void => {
    used.push(...proofFields);
    const [own] = proofFields;
    // A value with one proof of its own opens it; one worked out from several lists them.
    const footing =
      own === undefined || proofFields.length !== 1
        ? null
        : footingOf(own, label, saidOf(value, t), depth.proofs[own], t, ctx, page, claim);
    const row = fact(field, label, value, entriesFor(proofs, proofFields, t, ctx), page, footing);
    rows.push(field === 'payChangeNote' ? inBrief(row, t) : row);
  };

  // The pay is the one large figure: the most it can rise to is a plain tile.
  if (!unpaid && pay.cents !== null && max !== null) {
    add(
      'payMaxCents',
      {
        text: amountWithPeriod(max.cents, max.period, t, ctx),
        about: isAbout(max.cents, max.proof?.meta ?? null, null),
      },
      ['payMaxCents'],
      money,
      t('office:pay.max'),
    );
  }
  if (lead.includes('hours')) {
    // Said first.
  } else if (office.fullTime === true) {
    add('hoursPerWeek', words(t('office:pay.fullTime')), ['fullTime']);
  } else {
    add(
      'hoursPerWeek',
      toDisplayValue({ value: office.hoursPerWeek, meta: meta.hoursPerWeek ?? null }, (count) =>
        t('office:pay.hoursValue', { count }),
      ),
      ['hoursPerWeek'],
      claimAs((count) => t('office:pay.hoursValue', { count })),
    );
  }
  if (!lead.includes('term')) {
    add(
      'termYears',
      toDisplayValue({ value: office.termYears, meta: meta.termYears ?? null }, (count) =>
        t('office:pay.termValue', { count }),
      ),
      ['termYears'],
      claimAs((count) => t('office:pay.termValue', { count })),
    );
  }
  add('benefits', words(benefitsText(office.benefits, t)), ['benefits']);
  // Derived from the hours and the meeting times, whose proofs are its own.
  add('fitsDayJob', words(office.fitsDayJob === null ? null : fitsText(office.fitsDayJob, t)), [
    'hoursPerWeek',
    'meetingTimes',
  ]);
  // When it meets, as a fact of its own with its own footing.
  const meetings = depth.meetings.value;
  if (meetings !== null && meetings.length > 0) {
    add(
      'meetingTimes',
      words(meetsText(meetings, t)),
      ['meetingTimes'],
      undefined,
      t('office:pay.meets'),
    );
  }
  add(
    'termPayCents',
    toDisplayValue(
      // An unpaid office pays nothing over a term either: that is said once.
      {
        value: unpaid ? null : office.termPayCents,
        meta: weakest(pay.proof, meta.termYears),
      },
      (cents) => formatMoney(cents, ctx.locale),
    ),
    [pay.field, 'termYears'],
  );
  // Drawn only where it is known: an office with no hours has no rate to show.
  if (office.effectiveHourlyCents !== null) {
    const hourlyProof = weakest(pay.proof, meta.hoursPerWeek);
    add(
      'effectiveHourlyCents',
      toDisplayValue({ value: office.effectiveHourlyCents, meta: hourlyProof }, (cents) =>
        t('office:pay.hourlyValue', {
          amount: isAbout(cents, hourlyProof, null)
            ? formatEstimate(cents, ctx)
            : formatMoney(cents, ctx.locale),
        }),
      ),
      [pay.field, 'hoursPerWeek'],
    );
  }
  add('payChangeNote', wordsOfSource(office.payChangeNote), ['payChangeNote']);
  add(
    'termLimitTerms',
    toDisplayValue({ value: office.termLimitTerms, meta: meta.termLimitTerms ?? null }, (count) =>
      t('office:pay.termLimitValue', { count }),
    ),
    ['termLimitTerms'],
    claimAs((count) => t('office:pay.termLimitValue', { count })),
  );

  return {
    figure: saidFirst ? null : figure,
    rows: rows.filter(isKnown),
    sources: sectionSource(entriesFor(proofs, unique(used), t, ctx), 'pay-1', t, page),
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
  /** The power's footing, which the row opens (C-FieldProofSheet). */
  proof: FieldProofProps;
  onPress: () => void;
  testID: string;
};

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

export function presentControls(
  office: OfficeDetail,
  issues: readonly Issue[],
  t: TFunction,
  ctx: CardContext,
  page: Pick<OfficePageActions, 'openProof' | 'proofBind'>,
): PowerRow[] {
  return office.powers.map((power): PowerRow => {
    // The power's own footing: the text it was read from, its link and the day it was checked.
    const proof = plainProof(
      {
        label: fieldLabel('power', t),
        value: power.name,
        sourceUrl: power.sourceUrl,
        quote: power.quote,
        checkedAt: power.checkedAt,
        confidence: power.confidence,
        sourceWithheld: power.sourceWithheld,
      },
      t,
      ctx,
      page.proofBind(null),
    );
    return {
      key: power.powerId,
      title: power.name,
      relevance: relevanceWords(power.relevance, t),
      description: power.description,
      tiles: power.issueIds.map((issueId) => ({
        issueId,
        label: issueName(issueId, issues, t),
      })),
      proof,
      onPress: () => {
        page.openProof(proof);
      },
      testID: `${OFFICE_TEST_IDS.power}-${power.powerId}`,
    };
  });
}

// ---------------------------------------------------------------------------------------------------
// Block 7: the budget

export type BudgetProps = {
  number: BigNumberProps & { testID: string };
  /** What the sum counts, as its source names it: "Census of Governments". Null when not sent. */
  caption: string | null;
  /** The one caption that takes the caption's place: disputed, past its target, or worked out. */
  mark: FactMark | null;
  /** The figure's footing; with it the whole panel is one target. */
  proof: FieldProofProps | null;
  onPress?: () => void;
  sources: SourceLinkProps[];
};

type BudgetBasis = OfficeDepth['budget']['basis'];

/** What the budget figure counts, by the name of the survey it is from. */
function budgetBasisName(basis: BudgetBasis, t: TFunction): string | null {
  switch (basis) {
    case 'census_total_expenditure':
      return t('office:budget.basis.censusTotalExpenditure');
    case 'school_total_expenditure':
      return t('office:budget.basis.schoolTotalExpenditure');
    case null:
      return null;
    default:
      return assertNever(basis);
  }
}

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

/** The budget with the year it is of and what it counts; null where nobody knows it. */
export function presentBudget(
  office: OfficeDetail,
  t: TFunction,
  ctx: CardContext,
  page: OfficePageActions,
  depth: OfficeDepth = officeDepthOf(office),
): BudgetProps | null {
  const { budget } = office;
  const value = toDisplayValue({ value: budget.cents, meta: budget.meta }, (cents) =>
    formatBudgetFigure(cents, t, ctx),
  );
  if (value.text === null) {
    return null;
  }
  const said = value.about
    ? t('office:budget.a11y_about', { amount: value.text })
    : t('office:budget.a11y', { amount: value.text });
  const label = budgetLabel(depth.budget.year, depth.budget.basis, t);
  const footing = footingOf(
    'budget',
    label,
    saidOf(value, t),
    depth.budget.cents.proof,
    t,
    ctx,
    page,
    claimAs((cents) => formatBudgetFigure(cents, t, ctx)),
  );
  return {
    number: {
      value,
      label,
      size: 'display',
      itemKey: `office:${office.id}:budget`,
      accessibilityLabel: said,
      testID: `${OFFICE_TEST_IDS.field}-budget`,
    },
    caption: budgetBasisName(depth.budget.basis, t),
    mark: footing?.mark ?? null,
    proof: footing?.proof ?? null,
    ...(footing === null ? {} : { onPress: footing.onPress }),
    sources: sectionSource(
      entriesFor(pageFieldMeta(office, ctx.now), ['budget'], t, ctx),
      'budget-1',
      t,
      page,
    ),
  };
}

// ---------------------------------------------------------------------------------------------------
// Block 3b: how it is won

export type ElectoralProps = {
  number: BigNumberProps;
  proof: FieldProofProps | null;
  onPress?: () => void;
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
  page: Pick<OfficePageActions, 'openProof' | 'proofBind'>,
  depth: OfficeDepth = officeDepthOf(office),
): ElectoralProps | null {
  const { electoral } = depth;
  if (electoral === null) {
    return null;
  }
  const count = formatNumber(electoral.votesToWin, ctx.locale);
  const total = formatNumber(electoral.total, ctx.locale);
  const said = t('office:electoral.a11y', { count, total });
  const footing = footingOf(
    'electoral',
    fieldLabel('electoral', t),
    said,
    electoral.proof,
    t,
    ctx,
    page,
  );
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
    proof: footing?.proof ?? null,
    ...(footing === null ? {} : { onPress: footing.onPress }),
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
  /** Where the row was read; null where none of what it says has a source. */
  line: HolderLine | null;
  /** The footing of what the row says: the name, the party, the day they took the seat, the term's end. */
  proof: FieldProofProps | null;
  /** "Faces a retention vote on Nov 7, 2028."; null where the holder faces none. */
  retention: string | null;
  /** That the holder is not in the next race for the seat, over its own footing; null where nothing says so. */
  leaving: SourceLinkProps | null;
  /** The source of the roles under the name where it was not confirmed since, with its age; else null. */
  role: SourceLinkProps | null;
};

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/u;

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

/** The footing of the day `shownTermEnd` gives. */
function termEndProof(each: HolderDepth): Proof | null {
  return each.termEndedOn.value === null ? each.termEndsOn.proof : each.termEndedOn.proof;
}

/** The line under a featured holder the page does not list; the day a term ran to has no proof here. */
function featuredLine(office: OfficeDetail, t: TFunction, ctx: CardContext): string {
  const { featuredHolderSince: since, featuredHolderTermEnd: termEnd } = office;
  if (sentOrNull(office.featuredHolderTermEndedOn) !== null) {
    return t('common:termEnded');
  }
  const year = since === null ? null : since.slice(0, 4);
  const own = termEnd !== null && since !== null && termEnd < since ? null : termEnd;
  if (own !== null && termOver(office, own, ctx)) {
    return year === null ? t('office:holder.lastKnown') : t('office:holder.took', { since: year });
  }
  return year === null ? t('office:holder.current') : t('office:holder.since', { year });
}

/** Whether a stated term end is past by the office's own calendar: it is then never said as ahead (D-1111). */
function termOver(office: OfficeDetail, termEnd: string | null, ctx: CardContext): boolean {
  return termEnd !== null && termHasRun(termEnd, office.jurisdiction.timezone, ctx.now);
}

/** The first source of a proof says what it stands behind, where it does not say a value already. */
function saying(part: FieldProofProps, said: string): FieldProofProps {
  const [own, ...others] = part.sources;
  return own === undefined || own.value !== null
    ? part
    : { ...part, sources: [{ ...own, value: said }, ...others] };
}

/**
 * The footing of a holder's row as one sheet: the name, the party, the day the holder took the seat
 * and the day the term ends, each with its own source and what that source says. The confidence is
 * the least sure of them. Under the name stands only what is true of the name: how old another part
 * is, and how it was worked out, stands with that part's source (D-1140). Null where none of them has
 * a proof. `parts` are the same apart, for a line that stands for several holders.
 */
function holderProof(
  office: OfficeDetail,
  name: string,
  each: HolderDepth,
  termEnd: string | null,
  t: TFunction,
  ctx: CardContext,
  page: Pick<OfficePageActions, 'proofBind'>,
): { proof: FieldProofProps; parts: Record<'name' | 'term' | 'party', FieldProofProps[]> } | null {
  const bind = page.proofBind(null);
  const day = (sent: string | null): string =>
    sent === null
      ? t('common:notKnownYet')
      : ISO_DATE.test(sent)
        ? formatDate(sent, ctx.locale, 'medium')
        : sent;
  const apart: Record<'name' | 'term' | 'party', FieldProofProps[]> = {
    name: [],
    term: [],
    party: [],
  };
  const partyName = fieldLabel('party', t);
  const holderName = fieldLabel('holder', t);
  const party = presentPartyProof(partyName, each.party, t, ctx, bind);
  if (party !== null) {
    apart.party.push(
      saying(party, t('common:ui.factRow.label', { label: partyName, value: party.value })),
    );
  }
  if (each.since.value !== null && each.since.proof !== null) {
    const said = t('office:holder.sinceDate', { date: day(each.since.value) });
    apart.term.push(
      saying(presentFieldProof(holderName, said, each.since.proof, t, ctx, bind, day), said),
    );
  }
  const endProof = termEndProof(each);
  if (termEnd !== null && endProof !== null) {
    const end = day(termEnd);
    const said =
      each.termEndedOn.value !== null || termOver(office, termEnd, ctx)
        ? t('office:holder.ran', { end })
        : t('office:holder.until', { end });
    apart.term.push(saying(presentFieldProof(holderName, said, endProof, t, ctx, bind, day), said));
  }
  let parts = [...apart.party, ...apart.term];
  if (each.name !== null) {
    const own = presentNameProof(holderName, name, each.name, t, ctx, bind);
    apart.name.push(own);
    parts = parts.map((part) => besideName(part, t));
    // The sheet prints a citation with its first source, so a part that has one keeps that place.
    parts.splice(parts[0] === undefined || parts[0].ruleCitation === null ? 0 : 1, 0, own);
  }
  const [first] = parts;
  if (first === undefined) {
    return null;
  }
  let least: FieldProofProps | null = null;
  for (const part of parts) {
    if (
      part.confidenceLevel !== undefined &&
      (least?.confidenceLevel === undefined ||
        CONFIDENCE_ORDER[part.confidenceLevel] < CONFIDENCE_ORDER[least.confidenceLevel])
    ) {
      least = part;
    }
  }
  const firstOf = (read: (part: FieldProofProps) => string | null): string | null =>
    parts.map(read).find((text) => text !== null) ?? null;
  const derived = unique(
    parts.map((part) => part.derived).filter((text): text is string => text !== null),
  );
  const proof: FieldProofProps = {
    label: holderName,
    value: name,
    sources: parts.flatMap((part) => part.sources),
    confidence: least?.confidence ?? null,
    ...(least?.confidenceLevel === undefined ? {} : { confidenceLevel: least.confidenceLevel }),
    // Said of every source in the sheet, or of none.
    cadence: parts.every((part) => part.cadence === first.cadence) ? first.cadence : null,
    derived: derived.length === 0 ? null : derived.join(' '),
    // The sheet prints the citation with its first source, so only that source's is kept.
    ruleCitation: first.ruleCitation,
    disputed: firstOf((part) => part.disputed),
    stale: firstOf((part) => part.stale),
    ...bind,
  };
  return { proof, parts: apart };
}

/**
 * Where a holder's row was read, as one line: the source of the name (D-1140), else of the dates,
 * else of the party.
 */
function holderSourceLine(
  each: HolderDepth,
  termEnd: string | null,
  t: TFunction,
  ctx: CardContext,
): Omit<HolderLine, 'parts'> | null {
  const { name } = each;
  const text = name === null ? null : presentNameLine(name, t, ctx);
  if (name !== null && name.meta !== null && text !== null) {
    // One quiet line: how sure the source is stands in the footing it opens.
    return {
      kind: isFromResult(name) ? 'result' : 'name',
      confidence: null,
      text,
      reads: [name.meta],
      list: { statedOn: name.statedOn, statedBy: name.statedBy, old: oldListOf(name, ctx) },
      stale: name.stale,
      // A disputed name is kept apart by its footing; the note of its row says so.
      alone: false,
    };
  }
  const metas: Record<string, FieldMeta> = {};
  const since = each.since.value === null ? null : (each.since.proof?.meta ?? null);
  if (since !== null) {
    metas['since'] = since;
  }
  const term = termEnd === null ? null : (termEndProof(each)?.meta ?? null);
  if (term !== null) {
    metas['termEnd'] = term;
  }
  const [entry] = presentSources(
    metas,
    [
      { field: 'since', label: fieldLabel('holder', t) },
      { field: 'termEnd', label: fieldLabel('holder', t) },
    ],
    t,
    ctx,
  );
  if (entry !== undefined) {
    const reads = Object.values(metas);
    return {
      kind: 'term',
      confidence: entry.confidence,
      text: entry.line,
      reads,
      stale: reads.some((meta) => meta.stale),
      // Dates of two sites, or of which only one is late, are not what another row says.
      alone:
        new Set(
          reads.map((meta) => `${String(sourceDomain(meta.sourceUrl))} ${String(meta.stale)}`),
        ).size > 1,
    };
  }
  const { sourceUrl, proof } = each.party;
  const asOf = proof?.asOf ?? null;
  if (sourceDomain(sourceUrl) === null || asOf === null) {
    return null;
  }
  // A party read from a roster carries its source and its day, and no confidence.
  const read = { sourceUrl, checkedAt: asOf, ruleCitation: null };
  const stale = proof?.stale === true;
  return {
    kind: 'party',
    confidence: null,
    text: sourceLine({ ...read, stale }, t, ctx),
    reads: [read],
    stale,
    alone: false,
  };
}

/**
 * One holder as the page words them, in the hero and in "Who holds it" alike (D-944): the party as
 * tags, the year the holder took the seat and the day the term ends or ran to on one line, and one
 * note where the sources differ on the name or the party, or a date is worked out, disputed or past its
 * target.
 */
function holderParts(
  office: OfficeDetail,
  item: HolderItem,
  each: HolderDepth | undefined,
  testID: string,
  t: TFunction,
  ctx: CardContext,
  /** The day the line under the row says a late name was last confirmed: the note does not repeat it. */
  saidDay: string | null = null,
): { row: PersonRowProps; termEnd: string | null } {
  const { holder, entry } = item;
  const row = presentPersonRow(
    {
      kind: 'holder',
      entry,
      partisan: office.partisan,
      since: holder.since,
      seatLabel: holder.seatLabel,
      ...(each === undefined ? {} : { party: each.party }),
      testID,
    },
    t,
    ctx,
  );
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
  // One caption for the dates: the term's where the row states it, else the day the seat was taken.
  const dates = [
    termEnd === null || each === undefined ? null : termEndProof(each),
    holder.since === null ? null : (each?.since.proof ?? null),
  ];
  const marked = dates.find((proof) => presentFactMark(proof, t, ctx) !== null) ?? null;
  const mark = presentFactMark(marked, t, ctx);
  const aged = mark?.kind === 'stale' && marked !== null && staleDayOf(marked, ctx) === saidDay;
  const notes = [
    each?.name?.disputed === true ? t('common:proof.holderDisputed') : null,
    ended ? t('common:termEnded') : null,
    row.note ?? null,
    aged ? null : (mark?.text ?? null),
  ].filter((text): text is string => text !== null);
  return {
    row: { ...row, line, note: notes.length === 0 ? null : notes.join(' ') },
    termEnd,
  };
}

/**
 * How a count of ours was made, and the law it is held against, each with its own source. The day
 * the holder took the seat stands for the terms: the count's own file is no page a person can read.
 * Where that is fewer terms than the law allows, the count may be of more seats than this one.
 */
function termCountSources(
  office: OfficeDetail,
  holder: Holder,
  count: { said: string; meta: FieldMeta },
  t: TFunction,
  ctx: CardContext,
): SheetSource[] {
  const { since, fieldMeta } = holder;
  const { termYears, termLimitTerms } = office;
  const [taken] = presentSources(
    { since: fieldMeta.since },
    [{ field: 'since', label: count.said }],
    t,
    ctx,
  );
  const law = office.fieldMeta.termLimitTerms;
  const citation = law?.ruleCitation ?? count.meta.ruleCitation;
  let line: string | null = null;
  if (since !== null && termYears !== null && termYears > 0 && termLimitTerms !== null) {
    const { date: today } = localDateTimeIn(office.jurisdiction.timezone, ctx.now);
    const terms = termsSince(since, termYears, today);
    const inSeat = t('office:holder.termCount', {
      count: terms,
      since: formatDate(since, ctx.locale, 'long'),
      term: t('office:pay.termValue', { count: termYears }),
    });
    line = terms < termLimitTerms ? `${inSeat} ${t('office:holder.termCountSeats')}` : inSeat;
  }
  return [
    {
      id: 'term-count',
      quote: null,
      url: null,
      domain: null,
      ...taken,
      covers: count.said,
      confidence: count.meta.confidence,
      line,
    },
    ...presentSources(
      { termLimitTerms: law },
      [
        {
          field: 'termLimitTerms',
          label:
            citation === null
              ? t('office:holder.limitLaw')
              : t('office:holder.limitLawCited', { citation }),
        },
      ],
      t,
      ctx,
    ),
  ];
}

/**
 * That a holder has reached the term limit, or is not running, as one line that opens its source.
 * A term limit that no source states is said as the count it is, and opens how it was counted.
 * The answer sends it only while it speaks for the next vote on the seat. Where no source holds the
 * holder's own word, only what the list of candidates shows is said.
 */
function leavingLine(
  office: OfficeDetail,
  holder: Holder,
  t: TFunction,
  ctx: CardContext,
  page: Pick<OfficePageActions, 'openProof' | 'openSources' | 'proofBind'>,
): SourceLinkProps | null {
  const leaving = sentOrNull(holder.leaving);
  const proof = proofOf(leaving?.meta);
  if (leaving === null || proof === null) {
    return null;
  }
  const { reason, meta } = leaving;
  const testID = `${OFFICE_TEST_IDS.holderLeaving}-${holder.person.id}`;
  if (reason === 'term_limited' && meta.derived !== undefined) {
    const said = t('office:holder.termCounted');
    return {
      confidence: meta.confidence,
      text: said,
      onPress: () => {
        page.openSources(
          holder.person.name,
          termCountSources(office, holder, { said, meta }, t, ctx),
        );
      },
      testID,
    };
  }
  let said: string;
  if (reason === 'term_limited') {
    said = t('office:holder.termLimited');
  } else {
    said = meta.derived === undefined ? t('office:holder.notRunning') : t('office:holder.notFiled');
  }
  return {
    confidence: meta.confidence,
    text: said,
    onPress: () => {
      page.openProof(
        presentFieldProof(holder.person.name, said, proof, t, ctx, page.proofBind(null)),
      );
    },
    testID,
  };
}

/** Where the roles under the name were read, for a row of whose other words no source is known. */
function roleSourceLine(
  roles: readonly RoleLine[],
  t: TFunction,
  ctx: CardContext,
): HolderLine | null {
  const source = roleLineSource(roles);
  if (source === null || source.checkedOn === null) {
    return null;
  }
  const read = {
    sourceUrl: source.url,
    checkedAt: source.checkedOn,
    ruleCitation: null,
    ...(source.withheld ? { sourceWithheld: true as const } : {}),
  };
  return {
    kind: 'term',
    confidence: source.confidence,
    text: sourceLine({ ...read, stale: source.stale }, t, ctx),
    reads: [read],
    stale: source.stale,
    alone: true,
    parts: [],
  };
}

/** Every holder as the same row, in the order sent. */
export function presentHolders(
  office: OfficeDetail,
  officeholders: OfficeReadyData['officeholders'],
  t: TFunction,
  ctx: CardContext,
  page: OfficePageActions,
  depth: OfficeDepth = officeDepthOf(office),
  roles: OfficeReadyData['roles'] = {},
): HolderRow[] {
  return officeholders.map((item): HolderRow => {
    const { holder } = item;
    const each = holderDepthOf(depth, officeholders, holder);
    const { row, termEnd } = holderParts(
      office,
      item,
      each,
      `${OFFICE_TEST_IDS.holder}-${holder.person.id}`,
      t,
      ctx,
      each === undefined || each.name === null ? null : staleDayOf(each.name, ctx),
    );
    const footing =
      each === undefined
        ? null
        : holderProof(office, holder.person.name, each, termEnd, t, ctx, page);
    const line = each === undefined ? null : holderSourceLine(each, termEnd, t, ctx);
    const retentionNext = each?.retentionNext ?? null;
    const held = roles[holder.person.id] ?? [];
    const duty = presentRoleLine(held, t);
    // The source of the roles is one press from the row: on the person's own page, or behind the
    // line of the row itself where there is no page, or where the row does not say every role.
    // Roles not confirmed since have a line of their own, which says how old they are: the line of
    // the name would pass them off as read on its own day.
    const read = roleSourceLine(held, t, ctx);
    const old = read?.stale === true ? read : null;
    const own = old === null && held.length > 0 && (row.href === null || rolesLeftOut(held) > 0);
    const known =
      footing === null || line === null
        ? null
        : { ...line, parts: footing.parts[line.kind === 'result' ? 'name' : line.kind] };
    const bind = page.proofBind(null);
    return {
      leaving: leavingLine(office, holder, t, ctx, page),
      person: duty === null ? row : { ...row, duty },
      role:
        old === null
          ? null
          : {
              confidence: old.confidence,
              text: t('office:holder.role', { source: old.text }),
              onPress: () => {
                page.openProof(presentRoleProof(held, t, ctx, bind));
              },
              testID: `${OFFICE_TEST_IDS.holderRole}-${holder.person.id}`,
            },
      line: known === null ? (old === null ? read : null) : own ? { ...known, alone: true } : known,
      proof:
        footing !== null
          ? old === null
            ? withRoleSources(footing.proof, held, t, ctx)
            : footing.proof
          : held.length === 0 || old !== null
            ? null
            : presentRoleProof(held, t, ctx, bind),
      retention:
        retentionNext === null
          ? null
          : t('office:holder.retentionNext', {
              date: formatDate(retentionNext, ctx.locale, 'medium'),
            }),
    };
  });
}

/** One official page of the governing body: its words, the site it opens and where it was read. */
export type OfficialLink = {
  key: 'bodyPage' | 'contact';
  label: string;
  href: string;
  host: string;
  /** "wrencounty.gov. Checked Nov 9."; null where the page sends no proof. */
  source: string | null;
  testID: string;
};

/**
 * The official pages of the office's governing body (D-1110): its own page, then its contact page
 * under words that name the government, never the person who holds the office. The API sends each
 * with its proof only, and no contact page for a judge or a prosecutor. [] where it sends neither.
 * Where the page has the contact block (D-1125), that block holds the contact page.
 */
export function presentOfficialLinks(
  office: OfficeDetail,
  t: TFunction,
  ctx: CardContext,
  hasContactBlock = false,
): OfficialLink[] {
  const links: OfficialLink[] = [];
  const add = (
    key: OfficialLink['key'],
    href: string | null,
    meta: FieldMeta | undefined,
    label: string,
  ): void => {
    const host = sourceDomain(href);
    if (href !== null && host !== null) {
      links.push({
        key,
        label,
        href,
        host,
        source: meta === undefined ? null : sourceLine(meta, t, ctx),
        testID: `${OFFICE_TEST_IDS.officialLink}-${key}`,
      });
    }
  };
  const { fieldMeta } = office;
  add(
    'bodyPage',
    sentOrNull(office.bodyPageUrl),
    fieldMeta.bodyPageUrl,
    t('office:links.bodyPage'),
  );
  add(
    'contact',
    hasContactBlock ? null : sentOrNull(office.contactUrl),
    fieldMeta.contactUrl,
    contactLinkLabel(office.jurisdiction, t),
  );
  return links;
}

/** What is known of the board's seats, its majority and its split by party; null for an office that is no board. */
export function presentBoard(
  office: OfficeDetail,
  t: TFunction,
  /** With the page and its clock, the seats that are up open their footing. */
  footed: { ctx: CardContext; page: OfficePageActions; depth?: OfficeDepth } | null = null,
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
  const seatsUpFooting =
    footed === null
      ? null
      : footingOf(
          'seatsUpNext',
          seatsUpLabel,
          saidOf(seatsUp, t),
          (footed.depth ?? officeDepthOf(office)).proofs['seatsUpNext'],
          t,
          footed.ctx,
          footed.page,
          claimAs((up) => t('office:board.seatsUpNoSize', { up })),
        );
  const rows: Fact[] = [
    {
      key: 'seatsUpNext',
      label: seatsUpLabel,
      value: seatsUp,
      testID: idOf('seatsUpNext'),
      ...(seatsUpFooting ?? {}),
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
  return rows.filter(isKnown);
}

// ---------------------------------------------------------------------------------------------------
// Block 12: filing

export type FilingProps = {
  /** A party seat filled at a caucus or a meeting: the sentence in the deadline's place. */
  partySeat: { sentence: string; quote: string | null; source: SourceLinkProps | null } | null;
  /** A party seat chosen on the primary ballot: the line above the deadline. */
  primaryBallotLine: string | null;
  /** Null for a seat that is not filled by filing, and where no date is known. */
  deadline: DeadlineBlockProps | null;
  rows: Fact[];
  /** The official page of the state on where to vote; null without one, and until a vote is near. */
  whereToVote: { label: string; href: string } | null;
  sources: SourceLinkProps[];
  steps: { label: string; onPress: () => void; testID: string } | null;
};

function partySeatOf(
  office: OfficeDetail,
  t: TFunction,
  ctx: CardContext,
  page: OfficePageActions,
): FilingProps['partySeat'] {
  // With an election known the seat has a deadline, whatever the party's own rule says.
  const at = filledAt(office);
  if (at === null) return null;
  const sentence =
    at === 'caucus' ? t('office:partySelection.caucus') : t('office:partySelection.partyMeeting');
  const proof = office.fieldMeta.partySelection ?? null;
  const entries = entriesFor(pageFieldMeta(office, ctx.now), ['partySelection'], t, ctx);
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

/**
 * The next vote as a tile: its day, with what is voted on under it. One coming vote opens the
 * footing of its day; several open the list of them all, each with its source.
 */
function nextVoteFact(
  office: OfficeDetail,
  t: TFunction,
  ctx: CardContext,
  page: OfficePageActions,
): Fact[] {
  const votes = officeComingVotes(office, ctx.now);
  const [next] = votes;
  if (next === undefined) {
    return [];
  }
  const kind = comingVoteKind(next, t);
  const value = words(comingVoteDay(next, t, ctx.locale, 'weekday'));
  const label = t('office:vote.next');
  const day = (sent: string | null): string | null =>
    sent !== null && ISO_DATE.test(sent) ? formatDate(sent, ctx.locale, 'weekday') : sent;
  const footing = footingOf(
    'electionDate',
    kind,
    value.text,
    proofOf(next.election.electionDateMeta),
    t,
    ctx,
    page,
    day,
  );
  const row: Fact = {
    key: 'electionDate',
    label,
    value,
    line: kind,
    testID: `${OFFICE_TEST_IDS.field}-electionDate`,
  };
  if (footing === null) {
    return [row];
  }
  // The caption of a day that was worked out, disputed or past its target names the vote first.
  const mark =
    footing.mark === null
      ? null
      : { ...footing.mark, text: t('office:vote.marked', { kind, mark: footing.mark.text }) };
  if (votes.length === 1) {
    return [{ ...row, ...footing, mark }];
  }
  const entries = votes.flatMap((vote) =>
    presentSources(
      { electionDate: vote.election.electionDateMeta ?? undefined },
      [{ field: 'electionDate', label: comingVoteLine(vote, t, ctx.locale, 'weekday') }],
      t,
      ctx,
    ).map((entry) => ({ ...entry, id: vote.election.id })),
  );
  return [
    {
      ...row,
      mark,
      onPress: () => {
        page.openSources(t('office:vote.coming'), entries);
      },
    },
  ];
}

/** The kinds of rule in the order they are said. */
const RULE_KINDS: readonly EligibilityCheck['kind'][] = [
  'min_age',
  'residency',
  'registered_voter',
  'party_member',
  'outside_employment_ban',
  'resign_to_run',
];

function ruleWords(
  kind: EligibilityCheck['kind'] | null,
  checks: readonly EligibilityCheck[],
  t: TFunction,
): string {
  switch (kind) {
    case 'min_age': {
      const ages = new Set(checks.flatMap((each) => (each.kind === kind ? [each.value] : [])));
      const [age] = ages;
      // An age with a condition ("25 when sworn in"), or more than one, is read in the sheet.
      return ages.size === 1 && age !== undefined && /^\d+$/u.test(age)
        ? t('office:whoCanRun.ageFrom', { age })
        : t('office:whoCanRun.age');
    }
    case 'residency':
      return t('office:whoCanRun.residency');
    case 'registered_voter':
      return t('office:whoCanRun.registeredVoter');
    case 'party_member':
      return t('office:whoCanRun.partyMember');
    case 'outside_employment_ban':
      return t('office:whoCanRun.otherJobs');
    case 'resign_to_run':
      return t('office:whoCanRun.resignToRun');
    case 'other':
    case null:
    default:
      // `other`, and a kind a newer server sends.
      return t('office:whoCanRun.other');
  }
}

/**
 * Who can run: what the rules are about in one line, and in the sheet it opens each rule whole with
 * the text it was read from and its source. None for an office with no rule on file, which the
 * section's own line names. It says what the law asks, never whether a person meets it.
 */
function whoCanRunFact(
  office: OfficeDetail,
  t: TFunction,
  page: Pick<OfficePageActions, 'openSources'>,
): Fact[] {
  const checks = office.eligibility ?? [];
  if (checks.length === 0) {
    return [];
  }
  const kinds = RULE_KINDS.filter((kind) => checks.some((each) => each.kind === kind));
  const rest = checks.some(({ kind }) => !RULE_KINDS.includes(kind));
  const said = formatList(
    [...kinds, ...(rest ? [null] : [])].map((kind) => ruleWords(kind, checks, t)),
    t,
  );
  const label = fieldLabel('eligibility', t);
  const sources = checks.map((check, index): SheetSource => {
    const domain = sourceDomain(check.sourceUrl);
    return {
      id: `eligibility-${String(index + 1)}`,
      covers: eligibilityRequirement(check, t),
      // No day of a check is sent for a rule: its line says only that it has no link.
      line: domain === null ? noAddressWords(check.confidence !== 'low', t) : null,
      confidence: check.confidence,
      quote: check.quote,
      url: domain === null ? null : check.sourceUrl,
      domain,
      // A sure rule without an address has one that is kept back.
      withheld: domain === null && check.confidence !== 'low',
    };
  });
  return [
    {
      key: 'eligibility',
      label,
      value: wordsOfSource(said),
      onPress: () => {
        page.openSources(label, sources);
      },
      testID: `${OFFICE_TEST_IDS.field}-eligibility`,
    },
  ];
}

/** Filing: the deadline with its four parts, the facts a person acts on, and the way to the steps. */
export function presentFiling(
  office: OfficeDetail,
  t: TFunction,
  ctx: CardContext,
  page: OfficePageActions,
  depth: OfficeDepth = officeDepthOf(office),
): FilingProps {
  const proofs = pageFieldMeta(office, ctx.now);
  /** A filing fact with a proof of its own opens it. */
  const filed = (
    field: string,
    value: DisplayValue,
    proof: Proof | null | undefined,
    claim?: (sent: string | null) => string | null,
  ): Fact => {
    const label = fieldLabel(field, t);
    return fact(
      field,
      label,
      value,
      entriesFor(proofs, [field], t, ctx),
      page,
      footingOf(field, label, saidOf(value, t), proof, t, ctx, page, claim),
    );
  };
  /** A fee as the page words it: no fee is a known value, and reads as words. */
  const fee = (cents: number): string =>
    cents === 0 ? t('office:filing.noFee') : formatMoney(cents, ctx.locale);
  /** None needed is a known value too, and reads as words. */
  const signatures = (count: number): string =>
    count === 0 ? t('office:actionCard.noSignatures') : formatNumber(count, ctx.locale);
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
  if (partySeat === null && election !== null) {
    const block = presentDeadlineBlock(
      { ...deadlineInputOfElection(election, office), ...deadlineIds },
      t,
      ctx,
    );
    // A window nobody knows is named under the section, once.
    deadline = block.state === 'unknown' ? null : block;
  }

  const nextVote = nextVoteFact(office, t, ctx, page);
  const whereToVote = whereToVoteUrl(
    sentOrNull(office.voterInfoUrl),
    officeComingVotes(office, ctx.now),
    office.jurisdiction.timezone,
    ctx.now,
  );
  const rows: Fact[] = [
    filed(
      'filingFeeCents',
      toDisplayValue({ value: office.filingFeeCents, meta: meta.filingFeeCents ?? null }, fee),
      depth.proofs['filingFeeCents'],
      claimAs(fee),
    ),
    filed(
      'signaturesRequired',
      toDisplayValue(
        { value: office.signaturesRequired, meta: meta.signaturesRequired ?? null },
        signatures,
      ),
      depth.proofs['signaturesRequired'],
      claimAs(signatures),
    ),
    inBrief(
      filed('whereToFile', wordsOfSource(office.whereToFile), depth.proofs['whereToFile']),
      t,
    ),
    ...nextVote,
    ...whoCanRunFact(office, t, page),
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
    rows: rows.filter(isKnown),
    whereToVote: whereToVote === null ? null : { label: t('office:vote.where'), href: whereToVote },
    // A party seat's own source row is the section's first.
    sources: sectionSource(others, partySeat?.source == null ? 'filing-1' : 'filing-2', t, page),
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
      value: wordsOfSource(track.whereToFile),
    },
  ];
}

/** Whether a fact of a filing step that was read with the step itself is past its target (D-945). */
function trackStale(track: FilingTrack): boolean {
  return Object.values(track.fieldMeta).some(
    (meta) =>
      meta?.stale === true &&
      meta.checkedAt === track.checkedAt &&
      meta.sourceUrl === track.sourceUrl,
  );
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
        stale: trackStale(track),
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
// Block 12: how to run: every step onto the ballot, and what is due after filing (D-945)

export type RunStepProps = {
  key: string;
  title: string;
  /** "Due Nov 27, 2026"; null for a step with no date. */
  due: string | null;
  /** The fee, the signatures and the place, each only where the step states it. */
  rows: Fact[];
  /** The step's official form, where it has one an app may open. */
  form: { label: string; url: string; host: string; testID: string } | null;
  source: SourceLinkProps | null;
  testID: string;
};

export type RunProps = {
  /** The first step that is not yet due; null where no step is sent or every one is past. */
  nextStep: { head: string; step: RunStepProps } | null;
  /** Every step in the order sent; none where the API sends none. */
  steps: RunStepProps[];
  /** "See all 6 steps", which opens the steps sheet; null with no step to list. */
  allSteps: { label: string; onPress: () => void; testID: string } | null;
  /** The reports due after filing: null where none is sent, which draws nothing. */
  afterFiling: { head: string; rows: Fact[]; none: string | null } | null;
};

/** The catalog's title of a run-plan step; null for a step this build has no words for. */
function runStepTitle(key: string, t: TFunction): string | null {
  const name = key.replaceAll(/_([a-z0-9])/g, (_match, letter: string) => letter.toUpperCase());
  const id = `run:steps.${name}.title`;
  const text = t(id);
  return text === id || text === id.slice(id.indexOf(':') + 1) ? null : text;
}

function runStep(
  step: BallotStepView,
  title: string,
  index: number,
  t: TFunction,
  ctx: CardContext,
  page: Pick<OfficePageActions, 'openProof' | 'proofBind'>,
): RunStepProps {
  const testID = `${OFFICE_TEST_IDS.runStep}-${String(index + 1)}`;
  const due =
    step.dueOn === null
      ? null
      : t('office:run.due', { date: formatDate(step.dueOn, ctx.locale, 'medium') });
  const rows: Fact[] = [];
  if (step.feeCents !== null) {
    rows.push({
      key: 'feeCents',
      label: t('office:trackField.feeCents'),
      value: words(
        step.feeCents === 0 ? t('office:filing.noFee') : formatMoney(step.feeCents, ctx.locale),
      ),
    });
  }
  if (step.signatures !== null) {
    rows.push({
      key: 'signatures',
      label: t('office:trackField.signatures'),
      value: words(formatNumber(step.signatures, ctx.locale)),
    });
  }
  if (step.place !== null) {
    rows.push({
      key: 'whereToFile',
      label: t('office:trackField.whereToFile'),
      value: wordsOfSource(step.place),
    });
  }
  const host = sourceDomain(step.formUrl);
  const meta = step.proof?.meta ?? null;
  let source: SourceLinkProps | null = null;
  if (step.proof !== null && meta !== null) {
    const sheet = presentFieldProof(title, due ?? title, step.proof, t, ctx, page.proofBind(null));
    source = {
      confidence: meta.confidence,
      text: sourceLine(meta, t, ctx),
      onPress: () => {
        page.openProof(sheet);
      },
      testID: `${testID}-source`,
    };
  }
  return {
    key: step.key,
    title,
    due,
    rows,
    form:
      host === null || step.formUrl === null
        ? null
        : { label: t('office:run.form'), url: step.formUrl, host, testID: `${testID}-form` },
    source,
    testID,
  };
}

/** A report due after filing: its name, the day it is due, and the statute and calendar it rests on. */
function obligationRow(
  report: ObligationView,
  index: number,
  t: TFunction,
  ctx: CardContext,
  page: Pick<OfficePageActions, 'openSources'>,
): Fact {
  const id = `obligation-${String(index + 1)}`;
  const { confidence, checkedAt } = report;
  const domain = sourceDomain(report.sourceUrl);
  const entries: SourceEntry[] = [
    {
      id,
      covers: report.name,
      line: sourceLine(
        {
          sourceUrl: report.sourceUrl,
          quote: report.quote,
          confidence,
          checkedAt,
          ruleCitation: report.citation,
        },
        t,
        ctx,
      ),
      confidence,
      quote: report.quote,
      url: domain === null ? null : report.sourceUrl,
      domain,
      withheld: report.sourceUrl === null,
    },
  ];
  // The agency's published calendar is the second source of the same day.
  const calendar = sourceDomain(report.calendarSourceUrl);
  if (calendar !== null) {
    entries.push({
      id: `${id}-calendar`,
      covers: report.name,
      line: sourceLine(
        {
          sourceUrl: report.calendarSourceUrl,
          quote: null,
          confidence,
          checkedAt,
          ruleCitation: null,
        },
        t,
        ctx,
      ),
      confidence,
      quote: null,
      url: report.calendarSourceUrl,
      domain: calendar,
    });
  }
  return {
    key: id,
    label: report.name,
    // The list's head says that these are the days they are due.
    value: words(t('office:track.day', { date: formatDate(report.dueOn, ctx.locale, 'medium') })),
    // The calendar and the statute give different days (D-944).
    mark: report.disputed ? { kind: 'disputed', text: t('common:mark.disputed') } : null,
    onPress: () => {
      page.openSources(report.name, entries);
    },
    testID: `${OFFICE_TEST_IDS.obligation}-${String(index + 1)}`,
  };
}

/**
 * How to run, after the deadline and the tiles: the next step onto the ballot and the way to every
 * step, then the reports a candidate files afterwards. Steps are drawn only as sent, in the order
 * sent: an office the API sends none for has no next step, and a step this build has no title for
 * leaves the list undrawn rather than short. The next step is the first whose day has not passed
 * in the office's own zone; a step with no day is not past.
 */
export function presentRun(
  run: RunDepth,
  office: Pick<OfficeDetail, 'jurisdiction'>,
  t: TFunction,
  ctx: CardContext,
  page: Pick<OfficePageActions, 'openSources' | 'openProof' | 'proofBind' | 'openSteps'>,
): RunProps {
  const sent = run.steps ?? [];
  const titles = sent.map((step) => runStepTitle(step.key, t));
  const steps: RunStepProps[] = [];
  if (titles.every((title) => title !== null)) {
    sent.forEach((step, index) => {
      steps.push(runStep(step, titles[index] ?? '', index, t, ctx, page));
    });
  }
  const zone = office.jurisdiction.timezone;
  const nextAt =
    steps.length === 0
      ? -1
      : sent.findIndex((step) => step.dueOn === null || daysUntil(step.dueOn, zone, ctx.now) >= 0);
  const next = steps[nextAt];
  const { afterFiling } = run;
  return {
    nextStep: next === undefined ? null : { head: t('office:run.nextStep'), step: next },
    steps,
    allSteps:
      steps.length === 0
        ? null
        : {
            label: t('office:run.allSteps', { count: steps.length }),
            onPress: page.openSteps,
            testID: OFFICE_TEST_IDS.stepsOpen,
          },
    afterFiling:
      afterFiling === null
        ? null
        : {
            head: t('office:run.afterFiling'),
            rows: afterFiling.map((report, index) => obligationRow(report, index, t, ctx, page)),
            none: afterFiling.length === 0 ? t('office:run.afterFilingNone') : null,
          },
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

/**
 * Whether the mark stands with the list of what is still collected: where the page ends with one.
 * A complete record keeps it in the sources' head, for the list would deny it.
 */
export function markStandsWithMissing(data: OfficeReadyData): boolean {
  const { byId, empty } = data.sections;
  const lacks = empty.length > 0 || Object.values(byId).some(({ missing }) => missing.length > 0);
  return lacks && data.office.completeness !== 'complete';
}

/** Every source of the page, one entry per distinct source. */
export function presentPageSources(
  office: OfficeDetail,
  t: TFunction,
  ctx: CardContext,
): SourceEntry[] {
  return entriesFor(pageFieldMeta(office, ctx.now), PAGE_FIELDS, t, ctx);
}

export type RunningProps = {
  /** The number of people who filed or say they are running, for the section's head. */
  count: string;
  /** The people who filed, one row each in the order they were sent; every row has the same id. */
  rows: PersonRowProps[];
  showAll: { label: string; onPress: () => void; testID: string } | null;
  /** The sentence that says who has filed is not known; null where somebody is on file. */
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

/**
 * One filed candidate as C-PersonRow props. `menu` is the row's report control, or null for a
 * visitor. With `party`, the party as the race's ballot reads it stands beside the status (D-944).
 */
export function presentCandidateRow(
  item: { candidacy: CandidacyView; entry: PersonEntry },
  t: TFunction,
  ctx: CardContext,
  menu: ReactElement | null,
  party?: PartyFacts,
): PersonRowProps {
  return {
    ...presentPersonRow(
      {
        kind: 'candidate',
        entry: item.entry,
        candidacy: item.candidacy,
        ...(party === undefined ? {} : { party }),
        testID: OFFICE_TEST_IDS.candidateRow,
      },
      t,
      ctx,
    ),
    action: menu,
  };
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
  partyOf: (candidacy: CandidacyView) => PartyFacts | undefined = () => undefined,
): RunningProps {
  const count = formatNumber(candidates.total, ctx.locale);
  const { onShowAll } = candidates;
  return {
    count: formatNumber(candidates.total + declaredRunners.total, ctx.locale),
    rows: candidates.entries.map((item) =>
      presentCandidateRow(item, t, ctx, menuOf(item.candidacy), partyOf(item.candidacy)),
    ),
    showAll:
      onShowAll === null
        ? null
        : {
            label: t('office:running.showAll', { count }),
            onPress: onShowAll,
            testID: OFFICE_TEST_IDS.runningShowAll,
          },
    // Filing is what the sentence speaks of: a person who says they are running may not have filed.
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
    ...presentOfficeToggles(office, actions),
    onRun: actions.onRun,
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

export type ActionCardProps = {
  /** Where filing stands: null where nothing is known of it and where no next election is. */
  filing: {
    /** Set while filing is open: the days left, or on the last day its words alone. */
    days: DaysLeft | null;
    head: string;
    caution: string | null;
  } | null;
};

export type DaysLeft = { count: string | null; words: string };

/** The days left while filing is open, the day it closes until it has or a day it opens is said, and the line. */
type Closing = { days: DaysLeft | null; closesOn: string | null; closingLine: string | null };

/** Where filing stands: the day count while it is open, and the closing line where a date is known. */
function closingOf(office: OfficeDetail, t: TFunction, ctx: CardContext): Closing {
  const election = office.nextElectionDetail;
  if (election === null || office.filingStatus === 'no_election') {
    return { days: null, closesOn: null, closingLine: null };
  }
  const { window } = deadlineInputOfElection(election, office);
  // The office can have closed since its answer was read, and the election's own status not know it.
  const status = office.filingStatus === 'closed' ? 'closed' : window.status;
  const standing = filingStanding({ ...window, status }, ctx.now);
  if (window.closesOn === null || standing.state === 'none' || standing.state === 'unknown') {
    return { days: null, closesOn: null, closingLine: null };
  }
  let days: DaysLeft | null = null;
  if (standing.state === 'open' && standing.daysLeft <= COUNTED_DAYS) {
    days =
      standing.daysLeft === 0
        ? {
            count: null,
            words:
              window.closesTime === null
                ? t('office:actionCard.lastDayNoHour')
                : t('office:actionCard.lastDay'),
          }
        : {
            count: formatNumber(standing.daysLeft, ctx.locale),
            words: t('office:actionCard.left', { count: standing.daysLeft }),
          };
  }
  // A window that is not open yet names the day it opens.
  const date = (standing.state === 'opens' ? window.opensOn : null) ?? window.closesOn;
  return {
    days,
    closesOn:
      standing.state === 'open' || standing.state === 'closes'
        ? deadlineDate(window.closesOn, window.zone, ctx)
        : null,
    closingLine: closingLineText(
      {
        state: standing.state,
        date: deadlineDate(date, window.zone, ctx),
        time:
          window.closesTime === null ? null : formatLocalTime(window.closesTime, window.zone, t),
      },
      t,
    ),
  };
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

/** The action card's day count and its closing date. */
export function presentActionCard(
  office: OfficeDetail,
  t: TFunction,
  ctx: CardContext,
): ActionCardProps {
  const { days, closesOn, closingLine } = closingOf(office, t, ctx);
  let filing: ActionCardProps['filing'] = null;
  if (closesOn !== null) {
    filing = {
      days,
      head: t('office:actionCard.closes', { date: closesOn }),
      caution: t('common:confirmBeforeFiling'),
    };
  } else if (closingLine !== null) {
    filing = { days: null, head: closingLine, caution: null };
  }
  return { filing };
}

// ---------------------------------------------------------------------------------------------------
// What is not known yet

/** A missing fact by the name the list under its section gives it. */
function missingItemName(item: OfficeMissingItem, t: TFunction): string {
  // One literal call per item, so the catalog check can read every key.
  switch (item) {
    case 'holder':
      return t('office:missing.item.holder');
    case 'pay':
      return t('office:missing.item.pay');
    case 'hours':
      return t('office:missing.item.hours');
    case 'term':
      return t('office:missing.item.term');
    case 'benefits':
      return t('office:missing.item.benefits');
    case 'meetingTimes':
      return t('office:missing.item.meetingTimes');
    case 'termLimit':
      return t('office:missing.item.termLimit');
    case 'filingDeadline':
      return t('office:missing.item.filingDeadline');
    case 'filingFee':
      return t('office:missing.item.filingFee');
    case 'signatures':
      return t('office:missing.item.signatures');
    case 'whoCanRun':
      return t('office:missing.item.whoCanRun');
    case 'whereToFile':
      return t('office:missing.item.whereToFile');
    case 'electionDay':
      return t('office:missing.item.electionDay');
    case 'lean':
      return t('office:missing.item.lean');
    case 'results':
      return t('office:missing.item.results');
    case 'votesToWin':
      return t('office:missing.item.votesToWin');
    case 'campaignMoney':
      return t('office:missing.item.campaignMoney');
    case 'holderRecord':
      return t('office:missing.item.holderRecord');
    case 'powers':
      return t('office:missing.item.powers');
    case 'budget':
      return t('office:missing.item.budget');
    case 'seatsUpNext':
      return t('office:missing.item.seatsUpNext');
    case 'boardSize':
      return t('office:missing.item.boardSize');
    case 'ease':
      return t('office:missing.item.ease');
    case 'campaignCost':
      return t('office:missing.item.campaignCost');
    default:
      return assertNever(item);
  }
}

/** A section with nothing in it, by the name "Still collecting" gives it. */
function missingSectionName(id: OfficeSectionId, t: TFunction): string {
  switch (id) {
    case 'holders':
      return t('office:missing.section.holders');
    case 'pay':
      return t('office:missing.section.pay');
    case 'filing':
      return t('office:missing.section.filing');
    case 'lean':
      return t('office:missing.section.lean');
    case 'results':
      return t('office:missing.section.results');
    case 'win':
      return t('office:missing.section.win');
    case 'controls':
      return t('office:missing.section.controls');
    case 'budget':
      return t('office:missing.section.budget');
    case 'board':
      return t('office:missing.section.board');
    case 'effort':
      return t('office:missing.section.effort');
    default:
      return assertNever(id);
  }
}

/** A section by its head on the page, for the list of what it does not know. */
function sectionHead(id: OfficeSectionId, t: TFunction): string {
  switch (id) {
    case 'holders':
      return t('office:section.holders');
    case 'pay':
      return t('office:section.pay');
    case 'filing':
      return t('office:section.filing');
    case 'lean':
      return t('office:section.lean');
    case 'results':
      return t('office:section.results');
    case 'win':
      return t('office:section.win');
    case 'controls':
      return t('office:section.controls');
    case 'budget':
      return t('office:section.budget');
    case 'board':
      return t('office:section.board');
    case 'effort':
      return t('office:section.effort');
    default:
      return assertNever(id);
  }
}

/** What one section of the page does not know, for the list at the page's end. */
export type SectionGap = { id: OfficeSectionId; name: string; fields: string };

/**
 * What a drawn section does not know, as one line: "Hours, benefits." Null where nothing is
 * missing, and for a section with nothing in it, which "Still collecting" names. The filing
 * deadline is not in it: the filing section says itself that it is not known, beside whom to ask.
 */
export function presentMissing(
  sections: OfficeSections,
  id: OfficeSectionId,
  t: TFunction,
): string | null {
  const { known } = sections.byId[id];
  const missing = sections.byId[id].missing.filter((item) => item !== 'filingDeadline');
  if (known.length === 0 || missing.length === 0) {
    return null;
  }
  return t('office:missing.fields', {
    fields: missing
      .map((item) => missingItemName(item, t))
      .reduce((head, next) => t('common:list.joiner', { head, next })),
  });
}

/** What the drawn sections do not know, section by section, in the order of the page. */
export function presentGaps(sections: OfficeSections, t: TFunction): SectionGap[] {
  return OFFICE_SECTION_ORDER.flatMap((id) => {
    const fields = presentMissing(sections, id, t);
    return fields === null ? [] : [{ id, name: sectionHead(id, t), fields: capitalized(fields) }];
  });
}

/** The sections with nothing in them, as one list; null where every section has something. */
export function presentStillCollecting(sections: OfficeSections, t: TFunction): string | null {
  return sections.empty.length === 0
    ? null
    : formatList(
        sections.empty.map((id) => missingSectionName(id, t)),
        t,
      );
}
