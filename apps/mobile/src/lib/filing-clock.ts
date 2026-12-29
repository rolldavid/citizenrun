import { filingWindowState, localDateTimeIn, officeFilingWindow } from '@citizenrun/shared';
import type { FilingWindowInput, LocalDateTime, OfficeFiling } from '@citizenrun/shared';
import { useCallback, useMemo } from 'react';

import { useNow } from './now';

// L-filing-window-state changes only at a sourced closing minute or at a midnight in the window's
// zone. A screen that shows windows refreshes its clock at the next of those instants.

const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;

function wallMs({ date, time }: LocalDateTime): number {
  return Date.parse(`${date}T${time}:00.000Z`);
}

function dayAfter(date: string): string {
  return new Date(Date.parse(`${date}T00:00:00.000Z`) + DAY_MS).toISOString().slice(0, 10);
}

// The instant the wall-clock time `target` is reached in `zone` after `now`, corrected once for an
// offset change (daylight saving) between the two. Zone offsets are whole minutes, so the zone's
// minutes start with the UTC ones.
function instantOf(target: LocalDateTime, zone: string | null, now: Date): number {
  const at = now.getTime();
  const estimate = at - (at % MINUTE_MS) + wallMs(target) - wallMs(localDateTimeIn(zone, now));
  const corrected = estimate + wallMs(target) - wallMs(localDateTimeIn(zone, new Date(estimate)));
  // A wall time a change skips over has no instant of its own; the estimate is near enough.
  return corrected > at ? corrected : estimate;
}

/** The next instant after `now` at which the window's state or day count changes; null once it is closed or unknown. */
export function nextWindowChange(window: FilingWindowInput, now: Date): Date | null {
  let state: ReturnType<typeof filingWindowState>;
  try {
    state = filingWindowState(window, now);
  } catch (error) {
    if (error instanceof RangeError) return null;
    throw error;
  }
  if (state.state === 'unknown' || state.state === 'closed') return null;
  const local = localDateTimeIn(window.zone, now);
  const target =
    state.state === 'open' && state.daysLeft === 0 && window.closesTime !== null
      ? { date: local.date, time: window.closesTime }
      : { date: dayAfter(local.date), time: '00:00' };
  const at = instantOf(target, window.zone, now);
  return at > now.getTime() ? new Date(at) : null;
}

/** The earliest next change of any of the windows after `now`; null when none will change. */
export function nextFilingChange(windows: readonly FilingWindowInput[], now: Date): Date | null {
  let next: Date | null = null;
  for (const window of windows) {
    const at = nextWindowChange(window, now);
    if (at !== null && (next === null || at < next)) next = at;
  }
  return next;
}

/**
 * The current time of a screen that says where filing windows stand: it also moves at each closing
 * hour and at each midnight in a window's zone, where a day count or an opening changes. The windows
 * may be a new list on every render: the clock is set again only when one of them is another.
 */
export function useFilingNow(windows: readonly FilingWindowInput[]): Date {
  const key = JSON.stringify([
    ...new Set(
      windows
        .filter(({ closesOn }) => closesOn !== null)
        .map(({ opensOn, closesOn, closesTime, zone }) =>
          JSON.stringify({ opensOn, closesOn, closesTime, zone }),
        ),
    ),
  ]);
  const kept = useMemo(
    () => (JSON.parse(key) as string[]).map((each) => JSON.parse(each) as FilingWindowInput),
    [key],
  );
  const nextChange = useCallback((at: Date) => nextFilingChange(kept, at), [kept]);
  return useNow(nextChange);
}

/** The current time of a screen that shows these offices, moved at each change of their next filing. */
export function useOfficeNow(offices: readonly OfficeFiling[]): Date {
  return useFilingNow(offices.map(officeFilingWindow));
}
