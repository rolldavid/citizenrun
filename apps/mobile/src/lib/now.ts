import { localDateTimeIn } from '@citizenrun/shared';
import { focusManager } from '@tanstack/react-query';
import { createContext, useContext, useEffect, useRef, useState } from 'react';
import type { Context } from 'react';

/** A fixed time for useNow; provided only by the screen fixture registry, never by the app. */
export const NowOverrideContext: Context<Date | null> = createContext<Date | null>(null);

/** Milliseconds from `now` to the next local midnight; at least 1. */
export function msUntilNextLocalMidnight(now: Date): number {
  const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime();
  return Math.max(1, midnight - now.getTime());
}

/** The next instant after `now` at which what a screen shows changes; null when none is known. */
export type NextChange = (now: Date) => Date | null;

// The longest day a clock change makes, and an hour more.
const LONGEST_DAY = 26 * 3_600_000;

/** The start of the next calendar day in a zone, to the millisecond; the zone is read as an office's is. */
export function nextDayIn(zone: string | null, now: Date): Date {
  const today = localDateTimeIn(zone, now).date;
  let before = now.getTime();
  let after = before + LONGEST_DAY;
  while (after - before > 1) {
    const middle = Math.floor((before + after) / 2);
    if (localDateTimeIn(zone, new Date(middle)).date === today) {
      before = middle;
    } else {
      after = middle;
    }
  }
  return new Date(after);
}

/**
 * The current time, refreshed at local midnight, whenever the app regains focus, and at each instant
 * `nextChange` names (a sourced closing minute, say); steady otherwise. `nextChange` is kept stable
 * by the caller; a new one is asked at once, so data that arrives after its own boundary is shown
 * with the current time. Under a NowOverrideContext value it answers that value and sets no timer.
 */
export function useNow(nextChange?: NextChange): Date {
  const override = useContext(NowOverrideContext);
  const [now, setNow] = useState(() => override ?? new Date());
  const shown = useRef(now);
  useEffect(() => {
    shown.current = now;
  }, [now]);

  useEffect(() => {
    if (override !== null) {
      return undefined;
    }
    let timer: ReturnType<typeof setTimeout> | null = null;
    const schedule = (): void => {
      const current = new Date();
      const change = nextChange?.(current) ?? null;
      const wait = Math.min(
        msUntilNextLocalMidnight(current),
        change === null
          ? Number.POSITIVE_INFINITY
          : Math.max(1, change.getTime() - current.getTime()),
      );
      timer = setTimeout(() => {
        setNow(new Date());
        schedule();
      }, wait);
    };
    // A boundary between the time shown and the current time has passed already.
    const due = nextChange?.(shown.current) ?? null;
    if (due !== null && due.getTime() <= Date.now()) {
      setNow(new Date());
    }
    schedule();
    const unsubscribe = focusManager.subscribe((focused) => {
      if (focused) setNow(new Date());
    });
    return () => {
      if (timer !== null) clearTimeout(timer);
      unsubscribe();
    };
  }, [override, nextChange]);

  return override ?? now;
}
