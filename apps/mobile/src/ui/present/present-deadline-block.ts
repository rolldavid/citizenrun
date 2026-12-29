import {
  assertNever,
  deadlineFlag,
  deadlineLabel,
  electionWindow,
  filingStanding,
  formatDate,
  formatLocalTime,
  localDateTimeIn,
  sentOrNull,
  standingWindow,
  sureWindow,
  trackDispute,
} from '@citizenrun/shared';
import type {
  ElectionView,
  FilingStanding,
  FilingStandingInput,
  FilingTrack,
  FilingWindowInput,
  OfficeDetail,
  TFunction,
  WindowConflicts,
  WindowDispute,
} from '@citizenrun/shared';
import type { CardContext } from '@citizenrun/cards';

import type { DeadlineBlockProps } from '@/ui/components/deadline-block';

import { COUNTED_DAYS } from './counted-days';

export type DeadlineInput = {
  /** The window's dates, its closing time, the zone they are read in and what is known of its opening. */
  window: FilingStandingInput;
  /** What the sources of these dates differ on. */
  dispute: WindowDispute;
  itemKey: string;
  testID: string;
};

type DeadlineData = Omit<DeadlineInput, 'itemKey' | 'testID'>;

/** The days left at which an open window is flagged (C-DeadlineBlock). */
const FLAG_FROM_DAYS = 7;

/** An election's headline filing window. */
export function deadlineInputOfElection(
  election: ElectionView,
  office: Pick<OfficeDetail, 'jurisdiction'>,
): DeadlineData {
  return {
    window: {
      status: election.filingStatus,
      opensOn: election.filingOpens,
      closesOn: election.filingDeadline?.date ?? null,
      closesTime: election.filingDeadline?.time ?? null,
      zone: election.filingDeadline?.timezone ?? office.jurisdiction.timezone,
    },
    dispute: electionWindow(election).dispute,
  };
}

/** One filing track's window, with what the election's sources differ on for this very track. */
export function deadlineInputOfTrack(track: FilingTrack, conflict: WindowConflicts): DeadlineData {
  return {
    window: {
      status: null,
      opensOn: track.opensOn,
      openingBasis: sentOrNull(track.openingBasis),
      closesOn: track.closesOn,
      closesTime: track.closesTime,
      zone: track.timezone,
    },
    dispute: trackDispute(track, conflict),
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
  // Only an opening is said of a window with no closing date to give.
  const opening =
    state !== 'not_open' || opensOn === null
      ? []
      : [t('common:deadline.opensOn', { date: deadlineDate(opensOn, zone, ctx) })];
  if (state === 'unknown' || closesOn === null) {
    return opening;
  }
  switch (state) {
    case 'open':
      return [closesLine(closesOn, window, t, ctx, lastDay)];
    case 'not_open':
      return [...opening, closesLine(closesOn, window, t, ctx)];
    case 'closes':
      return [closesLine(closesOn, window, t, ctx)];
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
 * C-DeadlineBlock's props for one filing window at `ctx.now`: where the window stands and its dates. A
 * date or an hour that sources give two values for is left out and never said as certain (D-1175); a
 * window with no closing date to give says that the date is unavailable. The days left are counted
 * only while filing is open.
 */
export function presentDeadlineBlock(
  input: DeadlineInput,
  t: TFunction,
  ctx: CardContext,
): DeadlineBlockProps {
  const { itemKey, testID, dispute } = input;
  const window: FilingStandingInput = sureWindow(input.window, dispute);
  // Closed only once the last day a source gives has passed.
  const standing = filingStanding(
    { ...standingWindow(input.window, dispute), opensOn: window.opensOn },
    ctx.now,
  );
  const known = stateOf(standing);
  const state =
    dispute.closes !== null && (known === 'open' || known === 'closes') ? 'unknown' : known;
  if (state === 'unknown') {
    return {
      state,
      daysLeft: null,
      headline: t('office:field.filingDeadline'),
      flagLabel: null,
      lines: [t('common:dateUnavailable')],
      itemKey,
      testID,
    };
  }
  const daysLeft = standing.state === 'open' ? standing.daysLeft : null;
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
    itemKey,
    testID,
  };
}
