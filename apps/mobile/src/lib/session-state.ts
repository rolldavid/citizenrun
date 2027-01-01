import { useSyncExternalStore } from 'react';

import { links } from '@/platform/links';
import { session } from '@/platform/session';
import type { SessionPresence } from '@/platform/session';

const DEFAULT_PRESENCE: SessionPresence = 'unknown';

let presence: SessionPresence = DEFAULT_PRESENCE;
let ending = false;
let afterEnding: (() => void)[] = [];
let checkFailed = false;
const listeners = new Set<() => void>();

/**
 * True while this device is ending its own session (an account deletion in flight). The server then
 * closes the live socket with 4401 for that very end, and the flow that ends the session navigates.
 */
export function isSessionEnding(): boolean {
  return ending;
}

export function setSessionEnding(next: boolean): void {
  ending = next;
  if (next) return;
  const waiting = afterEnding;
  afterEnding = [];
  for (const run of waiting) run();
}

/** Runs `then` now, or once the end this device asked for came or was refused. */
export function afterSessionEnding(then: () => void): void {
  if (ending) afterEnding.push(then);
  else then();
}

/** Whether a session exists, as the whole app sees it; 'unknown' until set. */
export function getSessionPresence(): SessionPresence {
  return presence;
}

export function setSessionPresence(next: SessionPresence): void {
  if (next === presence) {
    return;
  }
  presence = next;
  notify();
}

function notify(): void {
  for (const listener of [...listeners]) {
    listener();
  }
}

/** Set by the root view-model: the question who is here was asked and got no answer. */
export function setSessionCheckFailed(next: boolean): void {
  if (next === checkFailed) {
    return;
  }
  checkFailed = next;
  notify();
}

/**
 * The presence to draw by. While the server cannot say who is here the person counts as a visitor, so
 * what needs no account works; the real answer takes over when it comes. Never a reason to redirect or
 * to end a session.
 */
export function getAssumedPresence(): SessionPresence {
  return presence === 'unknown' && checkFailed ? 'absent' : presence;
}

export function useAssumedPresence(): SessionPresence {
  return useSyncExternalStore(subscribeSessionPresence, getAssumedPresence, getAssumedPresence);
}

const SAID_BY_THE_PAGE = { account: 'present', visitor: 'absent' } as const;

export function getFramePresence(): SessionPresence {
  const assumed = getAssumedPresence();
  const viewer = assumed === 'unknown' ? links.pageViewer() : null;
  return viewer === null ? assumed : SAID_BY_THE_PAGE[viewer];
}

/**
 * The presence to draw the shell by: before the app knows who is here, what the server read as it
 * wrote the page, so the rail, the tabs and a visitor's bar stand from the first frame and nothing
 * moves for them. Only for what stands where: no request, redirect or action goes by it.
 */
export function useFramePresence(): SessionPresence {
  return useSyncExternalStore(subscribeSessionPresence, getFramePresence, getFramePresence);
}

export function subscribeSessionPresence(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useSessionPresence(): SessionPresence {
  return useSyncExternalStore(subscribeSessionPresence, getSessionPresence, getSessionPresence);
}

/** Restores 'unknown'. Called by tests. */
export function resetSessionPresence(): void {
  ending = false;
  afterEnding = [];
  setSessionCheckFailed(false);
  setSessionPresence(DEFAULT_PRESENCE);
}

/** Whether this is the app on a phone, which can reach the phone's calendar. The website cannot. */
export function isPhoneApp(): boolean {
  return session.credential === 'bearer';
}
