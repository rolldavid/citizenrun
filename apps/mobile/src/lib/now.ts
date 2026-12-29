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

/** The start of the next calendar day in a zone, to the millisecond. */
export function nextDayIn(zone: string, now: Date): Date {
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

// A device that sleeps holds its timers back, so a long wait ends late. The clock looks again after
// this long at the latest, and moves only where something has changed.
const LONGEST_WAIT_MS = 5 * 60_000;

/** One mounted useNow. `at` is the instant its next change is due, in milliseconds. */
type Watcher = { nextChange: NextChange | undefined; at: number; show: (now: Date) => void };

// The app's one clock: every mounted useNow waits on the same timer, set to the earliest instant any
// of them names, and all of them then show the same time. So two parts of a screen never stand on
// different sides of a closing hour, and no row has a timer of its own.
const watchers = new Set<Watcher>();
let timer: ReturnType<typeof setTimeout> | null = null;
let stopFocus: (() => void) | null = null;

function dueAt(nextChange: NextChange | undefined, now: Date): number {
  const midnight = now.getTime() + msUntilNextLocalMidnight(now);
  const change = nextChange?.(now) ?? null;
  return change === null
    ? midnight
    : Math.min(midnight, Math.max(now.getTime() + 1, change.getTime()));
}

function arm(): void {
  if (timer !== null) clearTimeout(timer);
  timer = null;
  if (watchers.size === 0) return;
  let next = Number.POSITIVE_INFINITY;
  for (const { at } of watchers) next = Math.min(next, at);
  timer = setTimeout(wake, Math.min(LONGEST_WAIT_MS, Math.max(1, next - Date.now())));
}

/** Shows the current time everywhere, and waits for what changes next from here. */
function refresh(): void {
  const now = new Date();
  for (const watcher of watchers) watcher.at = dueAt(watcher.nextChange, now);
  arm();
  for (const { show } of [...watchers]) show(now);
}

function wake(): void {
  const now = Date.now();
  for (const { at } of watchers) {
    if (at <= now) {
      refresh();
      return;
    }
  }
  // Nothing is due yet, or what named this instant is no longer on screen.
  arm();
}

function watch(watcher: Watcher): () => void {
  watchers.add(watcher);
  arm();
  // A device that slept has a timer that is late: the return sets a new one.
  stopFocus ??= focusManager.subscribe((focused) => {
    if (focused) refresh();
  });
  return () => {
    watchers.delete(watcher);
    if (watchers.size > 0) return;
    arm();
    stopFocus?.();
    stopFocus = null;
  };
}

/**
 * The current time, refreshed at local midnight, whenever the app regains focus, and at each instant
 * `nextChange` names (a sourced closing minute, say); steady otherwise. The clock is one for the
 * app: an instant one part names moves every part. `nextChange` is kept stable by the caller; a new
 * one is asked at once, so data that arrives after its own boundary is shown with the current time.
 * Under a NowOverrideContext value it answers that value and sets no timer.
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
    const current = new Date();
    const stop = watch({ nextChange, at: dueAt(nextChange, current), show: setNow });
    // A boundary between the time shown and the current time has passed already.
    const due = nextChange?.(shown.current) ?? null;
    if (due !== null && due.getTime() <= current.getTime()) refresh();
    return stop;
  }, [override, nextChange]);

  return override ?? now;
}
