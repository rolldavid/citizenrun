// D-1088: the day's reading is used up. The API answers 429 `daily_limit_reached` to a read, for one
// address without an account or for one account; what a screen says about it is kept here, in memory,
// until the next day begins or the person signs in or out.
import { ApiError } from '@citizenrun/shared';
import type { QueryClient } from '@tanstack/react-query';
import { useSyncExternalStore } from 'react';

import { getSessionPresence, subscribeSessionPresence } from './session-state';

const MS_PER_SECOND = 1_000;
const DAY_SECONDS = 86_400;

export type DailyLimit = {
  isVisitor: boolean; // true: an account goes on at once; false: only the next day helps
  until: Date; // when reading starts again: the next UTC midnight
};

let limit: DailyLimit | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<() => void>();

function change(next: DailyLimit | null): void {
  if (timer !== null) {
    clearTimeout(timer);
    timer = null;
  }
  if (next === limit) {
    return;
  }
  limit = next;
  for (const listener of [...listeners]) {
    listener();
  }
}

/** The limit reached, or null. One reached before a sign-in or a sign-out is not this person's. */
export function dailyLimit(): DailyLimit | null {
  return limit !== null && limit.isVisitor === (getSessionPresence() !== 'present') ? limit : null;
}

/** Keeps the limit when `error` is one; any other error changes nothing. */
export function noteDailyLimit(error: unknown, now: Date = new Date()): void {
  if (!(error instanceof ApiError) || error.code !== 'daily_limit_reached') {
    return;
  }
  const seconds = Math.min(error.retryAfterSeconds ?? DAY_SECONDS, DAY_SECONDS);
  change({
    isVisitor: getSessionPresence() !== 'present',
    until: new Date(now.getTime() + seconds * MS_PER_SECOND),
  });
  timer = setTimeout(() => {
    change(null);
  }, seconds * MS_PER_SECOND);
}

/** Watches every read of the app for the limit; returns the stop. Mounted once, by the root. */
export function watchDailyLimit(client: QueryClient): () => void {
  return client.getQueryCache().subscribe((event) => {
    if (event.type === 'updated' && event.action.type === 'error') {
      noteDailyLimit(event.action.error);
    }
  });
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  const stop = subscribeSessionPresence(listener);
  return () => {
    listeners.delete(listener);
    stop();
  };
}

/** The limit reached, for a screen that then says "sign up, or come back tomorrow"; else null. */
export function useDailyLimit(): DailyLimit | null {
  return useSyncExternalStore(subscribe, dailyLimit, dailyLimit);
}

/** Forgets the limit. Called by tests. */
export function resetDailyLimit(): void {
  change(null);
}
