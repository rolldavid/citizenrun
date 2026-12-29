import {
  deadlineLabel,
  filingWindowState,
  formatDate,
  formatLocalTime,
  localDateTimeIn,
} from '@citizenrun/shared';
import type {
  ElectionView,
  FilingTrack,
  FilingWindowInput,
  OfficeDetail,
  TFunction,
} from '@citizenrun/shared';
import type { CardContext } from '@citizenrun/cards';

import type { DeadlineBlockProps } from '@/ui/components/deadline-block';

import { COUNTED_DAYS } from './counted-days';

export type DeadlineInput = {
  /** The window's dates, its closing time and the zone they are read in (L-filing-window-state). */
  window: FilingWindowInput;
  conflict: ElectionView['deadlineConflict'];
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
      opensOn: election.filingOpens,
      closesOn: election.filingDeadline?.date ?? null,
      closesTime: election.filingDeadline?.time ?? null,
      zone: election.filingDeadline?.timezone ?? office.jurisdiction.timezone,
    },
    conflict: election.deadlineConflict,
  };
}

/** One filing track's window. */
export function deadlineInputOfTrack(track: FilingTrack): DeadlineData {
  return {
    window: {
      opensOn: track.opensOn,
      closesOn: track.closesOn,
      closesTime: track.closesTime,
      zone: track.timezone,
    },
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
): string {
  const date = deadlineDate(closesOn, window.zone, ctx);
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
): string[] {
  const { opensOn, closesOn, zone } = window;
  // A window with no closing date is `unknown`, and has no date to print.
  if (state === 'unknown' || closesOn === null) {
    return [];
  }
  switch (state) {
    case 'open':
      return [closesLine(closesOn, window, t, ctx)];
    case 'not_open':
      return [
        ...(opensOn === null
          ? []
          : [t('common:deadline.opensOn', { date: deadlineDate(opensOn, zone, ctx) })]),
        closesLine(closesOn, window, t, ctx),
      ];
    case 'closed':
      return [t('common:deadline.closedOn', { date: deadlineDate(closesOn, zone, ctx) })];
  }
}

/** The parts of a filing window that sources of an election give different values for. */
export type DisputedWindow = { opens: boolean; closes: boolean; hour: boolean };

/**
 * Which parts of the window are disputed. Such a date or hour is never said as certain, and none of
 * the two is picked: a summary leaves it out (D-1175). A conflict about a field this build does not
 * know is taken as one about the closing day.
 */
export function disputedWindow(conflict: ElectionView['deadlineConflict']): DisputedWindow {
  const found: DisputedWindow = { opens: false, closes: false, hour: false };
  for (const { field, computed, scraped } of conflict ?? []) {
    if (computed.value === null || scraped.value === null || computed.value === scraped.value) {
      continue;
    }
    if (field === 'opens_on') found.opens = true;
    else if (field === 'closes_time') found.hour = true;
    else found.closes = true;
  }
  return found;
}

/**
 * C-DeadlineBlock's props for one filing window at `ctx.now`: where the window stands and its dates. A
 * date or an hour that sources give two values for is left out and never said as certain (D-1175); a
 * window with no closing date to give says that the date is unavailable.
 */
export function presentDeadlineBlock(
  input: DeadlineInput,
  t: TFunction,
  ctx: CardContext,
): DeadlineBlockProps {
  const disputed = disputedWindow(input.conflict);
  const window: FilingWindowInput = {
    ...input.window,
    closesOn: disputed.closes ? null : input.window.closesOn,
    closesTime: disputed.closes || disputed.hour ? null : input.window.closesTime,
  };
  const { itemKey, testID } = input;
  const state = filingWindowState(window, ctx.now);
  if (state.state === 'unknown') {
    return {
      state: 'unknown',
      daysLeft: null,
      headline: t('office:field.filingDeadline'),
      flagLabel: null,
      lines: [t('common:dateUnavailable')],
      itemKey,
      testID,
    };
  }
  const daysLeft = state.state === 'open' ? state.daysLeft : null;
  const opensUnsure = state.state === 'not_open' && disputed.opens;
  const ahead = state.state === 'not_open' ? state.opensInDays : daysLeft;
  const lines = linesOf(state.state, opensUnsure ? { ...window, opensOn: null } : window, t, ctx);
  // Too far ahead to count the days, or no sure day to count to: the date is the headline.
  const [date] = opensUnsure || (ahead !== null && ahead > COUNTED_DAYS) ? lines : [];
  return {
    state: state.state,
    daysLeft,
    headline: date ?? deadlineLabel(state, window.zone, t),
    flagLabel:
      daysLeft !== null && daysLeft <= FLAG_FROM_DAYS
        ? t('common:deadline.flag', { count: daysLeft })
        : null,
    lines: date === undefined ? lines : lines.slice(1),
    itemKey,
    testID,
  };
}
