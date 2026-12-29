import {
  assertNever,
  deadlineFlag,
  deadlineLabel,
  filingStanding,
  formatDate,
  formatLocalTime,
  localDateTimeIn,
  sentOrNull,
} from '@citizenrun/shared';
import type {
  ElectionView,
  FilingStanding,
  FilingStandingInput,
  FilingTrack,
  FilingWindowInput,
  OfficeDetail,
  TFunction,
} from '@citizenrun/shared';
import type { CardContext } from '@citizenrun/cards';

import type { DeadlineBlockProps } from '@/ui/components/deadline-block';

import { COUNTED_DAYS } from './counted-days';
import { sourceDomain, sourceLine } from './present-sources';
import type { SourceProof } from './present-sources';

export type DeadlineInput = {
  /** The window's dates, its closing time, the zone they are read in and what is known of its opening. */
  window: FilingStandingInput;
  /** The proof of the closing date; null when it has none. */
  proof: SourceProof | null;
  conflict: ElectionView['deadlineConflict'];
  onOpenSource: () => void;
  itemKey: string;
  testID: string;
  sourceTestID: string;
};

type DeadlineData = Omit<DeadlineInput, 'onOpenSource' | 'itemKey' | 'testID' | 'sourceTestID'>;

/** The days left at which an open window is flagged (C-DeadlineBlock). */
const FLAG_FROM_DAYS = 7;

const CALENDAR_DATE = /^\d{4}-\d{2}-\d{2}$/u;

/** An election's headline filing window, with the office's proof of the deadline. */
export function deadlineInputOfElection(
  election: ElectionView,
  office: Pick<OfficeDetail, 'fieldMeta' | 'jurisdiction'>,
): DeadlineData {
  return {
    window: {
      status: election.filingStatus,
      opensOn: election.filingOpens,
      closesOn: election.filingDeadline?.date ?? null,
      closesTime: election.filingDeadline?.time ?? null,
      zone: election.filingDeadline?.timezone ?? office.jurisdiction.timezone,
    },
    proof: office.fieldMeta.filingDeadline ?? null,
    conflict: election.deadlineConflict,
  };
}

/** One filing track's window, with the track's proof of its closing date. */
export function deadlineInputOfTrack(track: FilingTrack): DeadlineData {
  return {
    window: {
      status: null,
      opensOn: track.opensOn,
      openingBasis: sentOrNull(track.openingBasis),
      closesOn: track.closesOn,
      closesTime: track.closesTime,
      zone: track.timezone,
    },
    proof: track.fieldMeta.closesOn ?? null,
    conflict: null,
  };
}

/** "Fri, Nov 27" in the current local year, "Nov 27, 2027" otherwise. */
export function deadlineDate(date: string, zone: string | null, ctx: CardContext): string {
  const thisYear = localDateTimeIn(zone, ctx.now).date.slice(0, 4);
  return formatDate(date, ctx.locale, date.slice(0, 4) === thisYear ? 'weekdayShort' : 'medium');
}

/** The closing date, with its hour only where a source states one; the hour is never converted (D-081). */
function closesLine(
  closesOn: string,
  window: FilingWindowInput,
  t: TFunction,
  ctx: CardContext,
  lastDay = false,
): string {
  const date = deadlineDate(closesOn, window.zone, ctx);
  if (lastDay && window.closesTime === null) {
    return t('common:deadline.closesOnNoHour', { date });
  }
  return window.closesTime === null
    ? t('common:deadline.closesOn', { date })
    : t('common:deadline.closesOnAt', {
        date,
        time: formatLocalTime(window.closesTime, window.zone, t),
      });
}

function linesOf(
  state: DeadlineBlockProps['state'],
  window: FilingWindowInput,
  t: TFunction,
  ctx: CardContext,
  lastDay: boolean,
): string[] {
  const { opensOn, closesOn, zone } = window;
  // A window with no closing date is `unknown`, and has no date to print.
  if (state === 'unknown' || closesOn === null) {
    return [];
  }
  switch (state) {
    case 'open':
      return [closesLine(closesOn, window, t, ctx, lastDay)];
    case 'not_open':
      return [
        ...(opensOn === null
          ? []
          : [t('common:deadline.opensOn', { date: deadlineDate(opensOn, zone, ctx) })]),
        closesLine(closesOn, window, t, ctx),
      ];
    case 'closes':
      return [closesLine(closesOn, window, t, ctx), t('common:deadline.opensUnknown')];
    case 'closed':
      return [t('common:deadline.closedOn', { date: deadlineDate(closesOn, zone, ctx) })];
  }
}

function stateOf({ state }: FilingStanding): DeadlineBlockProps['state'] {
  if (state === 'none') return 'unknown';
  return state === 'opens' ? 'not_open' : state;
}

/**
 * The headline that says where filing stands: "Filing opens in 9 days", "Filing closes in 12 days",
 * "Filing closed". Null where a date says it: filing not known to be open, or more days than are counted.
 */
function headlineOf(
  standing: FilingStanding,
  { closesTime, zone }: FilingStandingInput,
  t: TFunction,
): string | null {
  switch (standing.state) {
    case 'none':
    case 'unknown':
      return t('cards:deadline.unknown');
    case 'opens':
      return standing.opensInDays > COUNTED_DAYS
        ? null
        : t('cards:deadline.opensIn', { count: standing.opensInDays });
    case 'closes':
      return null;
    case 'open':
      return standing.daysLeft > COUNTED_DAYS
        ? null
        : deadlineLabel({ state: 'open', daysLeft: standing.daysLeft, closesTime }, zone, t);
    case 'closed':
      return t('cards:deadline.closed');
    default:
      return assertNever(standing);
  }
}

/**
 * The sentence of a deadline conflict: both dates, each with where it comes from. The entry about
 * the closing date when there is one, else the first; null when there is none, a value is missing,
 * or a value is not a calendar date.
 */
export function deadlineConflictText(
  conflict: ElectionView['deadlineConflict'],
  zone: string | null,
  t: TFunction,
  ctx: CardContext,
  surface: 'summary' | 'step' = 'summary',
): string | null {
  const entry = conflict?.find((each) => each.field === 'closes_on') ?? conflict?.[0];
  if (entry === undefined) {
    return null;
  }
  const { computed, scraped } = entry;
  if (computed.value === null || scraped.value === null) {
    return null;
  }
  if (!CALENDAR_DATE.test(computed.value) || !CALENDAR_DATE.test(scraped.value)) {
    return null;
  }
  const dates = {
    computed: deadlineDate(computed.value, zone, ctx),
    scraped: deadlineDate(scraped.value, zone, ctx),
  };
  const domain = sourceDomain(scraped.sourceUrl);
  // A step shows both sources without selecting either date.
  if (surface === 'step') {
    if (domain === null) return t('common:deadline.stepConflictPlain', dates);
    return computed.ruleCitation === null
      ? t('common:deadline.stepConflictNoCitation', { ...dates, domain })
      : t('common:deadline.stepConflict', { ...dates, citation: computed.ruleCitation, domain });
  }
  if (domain === null) {
    return t('common:deadline.conflictPlain', dates);
  }
  return computed.ruleCitation === null
    ? t('common:deadline.conflictNoCitation', { ...dates, domain })
    : t('common:deadline.conflict', { ...dates, citation: computed.ruleCitation, domain });
}

/**
 * C-DeadlineBlock's props for one filing window at `ctx.now`: where the window stands, its dates,
 * the source row of its proof, the caution every state carries (D-515) and a conflict's sentence.
 * The days left are counted only while filing is open.
 */
export function presentDeadlineBlock(
  input: DeadlineInput,
  t: TFunction,
  ctx: CardContext,
): DeadlineBlockProps {
  const { window, proof } = input;
  const standing = filingStanding(window, ctx.now);
  const daysLeft = standing.state === 'open' ? standing.daysLeft : null;
  const state = stateOf(standing);
  const lines = linesOf(state, window, t, ctx, daysLeft === 0);
  const counted = headlineOf(standing, window, t);
  // Nothing to count, or too far ahead to: the date is the headline.
  const [date] = counted === null ? lines : [];
  return {
    state,
    daysLeft,
    headline: counted ?? date ?? t('cards:deadline.unknown'),
    flagLabel: daysLeft !== null && daysLeft <= FLAG_FROM_DAYS ? deadlineFlag(daysLeft, t) : null,
    lines: date === undefined ? lines : lines.slice(1),
    source:
      state === 'unknown' || proof === null
        ? null
        : {
            confidence: proof.confidence,
            text: sourceLine(proof, t, ctx),
            onPress: input.onOpenSource,
            testID: input.sourceTestID,
          },
    caution: t('common:confirmBeforeFiling'),
    conflict: deadlineConflictText(input.conflict, window.zone, t, ctx),
    itemKey: input.itemKey,
    testID: input.testID,
  };
}
