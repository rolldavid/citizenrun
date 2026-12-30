import { buildOfficeHeroModel, illustrationFor } from '@citizenrun/cards';
import type { CardContext } from '@citizenrun/cards';
import {
  assertNever,
  comingVoteDay,
  comingVoteKind,
  capitalized,
  comingVoteLine,
  contactLinkLabel,
  firstSentence,
  formatMoney,
  formatNumber,
  isAbout,
  partyLabel,
  sentOrNull,
} from '@citizenrun/shared';
import type { CandidacyView, FieldMeta, Issue, OfficeDetail, TFunction } from '@citizenrun/shared';
import { formatList } from '@citizenrun/shared/pages/words';
import { deadlineDate, officeComingVotes } from '@citizenrun/shared/pages/filing-words';
import {
  agreed,
  compactMoney,
  factOf,
  payMaxOf,
  payOf,
  words,
} from '@citizenrun/shared/pages/office-about';
import type { Fact, PayPeriod } from '@citizenrun/shared/pages/office-about';
import { holderWords } from '@citizenrun/shared/pages/office-holder';
import type { HolderWords } from '@citizenrun/shared/pages/office-holder';
import { officePlaceLine } from '@citizenrun/shared/pages/office-top';

import type { OfficeReadyData } from '@/features/office/view-models/office.types';
import type { DiscussSubject } from '@/lib/discuss-slot';
import type { PersonEntry } from '@/lib/view-models/common.types';
import { DEPTH_TEST_IDS, officeDepthOf, partyFactsOf } from '@/lib/view-models/depth';
import type { OfficeDepth, PartyFacts } from '@/lib/view-models/depth.types';
import type { SignUpSubject } from '@/lib/view-models/sign-up.types';
import type { ActionRowProps } from '@/ui/components/action-row';
import type { BigNumberProps } from '@/ui/components/big-number';
import type { PersonRowProps } from '@/ui/components/person-row';
import type { PillProps } from '@/ui/components/pill';
import { toDisplayValue } from '@/ui/display-value';
import type { DisplayValue } from '@/ui/display-value';
import {
  issueShortName,
  presentOfficeToggles,
  presentPersonRow,
  presentRunSlot,
  sourceDomain,
} from '@/ui/present';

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

type FitsDayJob = NonNullable<OfficeDetail['fitsDayJob']>;
type MeetingTime = NonNullable<OfficeDetail['meetingTimes']>[number];
type Benefit = NonNullable<OfficeDetail['benefits']>[number];

const BUDGET_COMPACT_FROM_CENTS = 100_000_000;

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

// ---------------------------------------------------------------------------------------------------
// Block 1: the hero

/** The office as the sign-up prompt shows it: its title, its place and the day filing closes. */
export function presentSignUpSubject(
  office: OfficeDetail,
  t: TFunction,
  ctx: CardContext,
): SignUpSubject {
  const place = officePlaceLine(office, t);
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
  const place = officePlaceLine(office, t);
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
    place: officePlaceLine(office, t),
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

// ---------------------------------------------------------------------------------------------------
// Block 2: the standing notices

// ---------------------------------------------------------------------------------------------------
// The pay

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

// ---------------------------------------------------------------------------------------------------
// Block 5: pay and time

/** The budget figure: whole below $1,000,000, compact from there. */
export function formatBudgetFigure(cents: number, t: TFunction, ctx: CardContext): string {
  return cents < BUDGET_COMPACT_FROM_CENTS
    ? formatMoney(cents, ctx.locale)
    : compactMoney(cents, t, ctx);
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

export type HolderRow = {
  person: PersonRowProps;
  /** "Faces a retention vote on Nov 7, 2028."; null where the holder faces none. */
  retention: string | null;
  /** That the holder is not in the next race for the seat; null where nothing says so. */
  leaving: string | null;
};

/** Every holder has their words: the two lists are as long as each other. */
const NOTHING_SAID: HolderWords = { line: '', duty: null, leaving: null, retention: null };

/** Every holder as the same row, in the order sent. */
export function presentHolders(
  office: OfficeDetail,
  officeholders: OfficeReadyData['officeholders'],
  t: TFunction,
  ctx: CardContext,
  depth: OfficeDepth = officeDepthOf(office),
  roles: OfficeReadyData['roles'] = {},
): HolderRow[] {
  const said = holderWords(office, officeholders, depth, roles, t, ctx);
  return officeholders.map(({ holder, entry }, index): HolderRow => {
    const { line, duty, leaving, retention } = said[index] ?? NOTHING_SAID;
    const { person } = entry;
    const row: PersonRowProps = {
      image: person.photo === null ? null : { key: person.photo.key, url: person.photo.url },
      name: person.name,
      handle: null,
      tag: null,
      action: null,
      href: entry.href,
      testID: `${OFFICE_TEST_IDS.holder}-${holder.person.id}`,
      line,
      note: null,
    };
    return { person: duty === null ? row : { ...row, duty }, leaving, retention };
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
