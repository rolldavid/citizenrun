// D-1088: what a visitor pressed before they had an account, finished once after they have one. The
// device keeps the kind and the public id for an hour, in the visit's store; never a text and never a
// path. The page to return to is worked out from the action, so no stored value can choose it.
import type { ErrorCode, RouteClass } from '@citizenrun/shared';
import { useSyncExternalStore } from 'react';

import { exploreMapHref, navigateTo, signInHref } from '@/lib/navigation';
import { getSessionPresence } from '@/lib/session-state';
import { setSignUpRequest } from '@/lib/sign-up-request';
import type { Href } from '@/lib/view-models/common.types';
import { storage } from '@/platform/storage';
import type { PendingAction, PendingActionRecord } from '@/platform/storage';
import type { SignUpSubject } from '@/lib/view-models/sign-up.types';

export type { PendingAction, PendingActionRecord } from '@/platform/storage';

/** A press that needs an account; `post` opens Create afterwards and leaves nothing to finish. */
export type AccountAction = PendingAction | { kind: 'post' };

const KEY = 'action.pending';
const EXPLORE: Href = '/explore';

/** The page of the item the action is about. */
export function pageOfAction(action: AccountAction): Href {
  switch (action.kind) {
    case 'run':
    case 'follow_office':
    case 'bookmark_office':
    case 'discuss_office':
      return `/office/${action.slug}`;
    case 'follow_person':
    case 'discuss_person':
      return `/c/${action.slug}`;
    case 'follow_user':
    case 'message':
    case 'help':
      return `/u/${action.handle}`;
    case 'like_post':
    case 'comment':
      return `/p/${action.postId}`;
    case 'like_issue':
      return EXPLORE;
    case 'post':
      return '/create';
  }
}

/** Where the person returns after sign-in: a comment, a message and a post open their own page. */
export function returnPathOf(action: AccountAction, from: PendingActionRecord['from']): Href {
  const opensItsPage =
    action.kind === 'comment' || action.kind === 'message' || action.kind === 'post';
  return from === 'explore' && !opensItsPage ? EXPLORE : pageOfAction(action);
}

/** Explore, or its map on the office its address names. */
export function explorePathOf(office: string | null): Href {
  return office === null ? EXPLORE : exploreMapHref(office);
}

/**
 * Where a press was made, for the way back to it. `office` is the one Explore's address names: the
 * person returns to its district, and the device does not keep it.
 */
export type ReturnOptions = { from?: PendingActionRecord['from']; office?: string | null };

/**
 * A press that needs an account. With a `subject`, null included, the sign-up prompt asks in place
 * and keeps nothing until a way in is chosen; a person with an account has the action done at once.
 * With none, the press is kept and sign-in opens.
 */
export function askForAccount(
  action: AccountAction,
  options: ReturnOptions & { subject?: SignUpSubject | null } = {},
): void {
  const { subject, ...back } = options;
  if (subject === undefined) {
    keepForSignIn(action, back);
  } else {
    setSignUpRequest({ action, back, subject });
  }
}

/** Keeps the press and opens sign-in. A later press replaces an earlier one. */
export function keepForSignIn(action: AccountAction, options: ReturnOptions = {}): void {
  const from = options.from ?? 'page';
  if (action.kind === 'post') {
    dropPendingAction();
  } else {
    storage.set(KEY, { action, from, savedAt: new Date().toISOString() });
  }
  const back = returnPathOf(action, from);
  navigateTo(signInHref(back === EXPLORE ? explorePathOf(options.office ?? null) : back));
}

/** The kept press, which stays kept. */
export function keptPendingAction(): PendingActionRecord | null {
  return storage.get(KEY);
}

/** Notes who the kept press is done for: a page that loads again meanwhile does it for nobody else. */
export function keepPendingActionFor(record: PendingActionRecord, person: string): void {
  storage.set(KEY, { ...record, person });
}

/** The kept press, which is then forgotten: a second call answers null, so it can run only once. */
export function takePendingAction(): PendingActionRecord | null {
  const record = storage.get(KEY);
  if (record !== null) {
    storage.remove(KEY);
  }
  return record;
}

/** Forgets the kept press. */
export function dropPendingAction(): void {
  takePendingAction();
}

// The pages a person may open from sign-in and come back from.
const READ_FROM_SIGN_IN: ReadonlySet<string> = new Set(['/terms', '/privacy', '/content-policy']);
let atSignIn = false;

/**
 * Follows a visitor's path: leaving sign-in without an account forgets the press, so an old one can
 * never run after a later sign-in that was made for something else.
 */
export function followVisitorPath(path: string, routeClass: RouteClass): void {
  if (routeClass === 'auth' || routeClass === 'onboarding') {
    atSignIn = true;
    return;
  }
  if (!atSignIn || READ_FROM_SIGN_IN.has(path)) {
    return;
  }
  atSignIn = false;
  if (getSessionPresence() === 'absent') {
    dropPendingAction();
  }
}

export type PendingActionResult = {
  action: PendingAction;
  status: 'done' | 'failed';
  /** Why it failed; null when it is done. */
  errorCode: ErrorCode | null;
  onRetry: () => void;
  onDismiss: () => void;
};

let result: PendingActionResult | null = null;
const listeners = new Set<() => void>();

/** The result as it stands, for code outside React. */
export function pendingActionResult(): PendingActionResult | null {
  return result;
}

function subscribeResult(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Sets what the finished press came to; null clears it. Memory only. */
export function setPendingActionResult(next: PendingActionResult | null): void {
  if (next === result) {
    return;
  }
  result = next;
  for (const listener of [...listeners]) {
    listener();
  }
}

/** What the press made before sign-in came to, until it is dismissed; null when there is none. */
export function usePendingActionResult(): PendingActionResult | null {
  return useSyncExternalStore(subscribeResult, pendingActionResult, pendingActionResult);
}

// The post whose composer takes the focus once, after a visitor's press on Comment. Memory only.
let commentFocusPostId: string | null = null;
const commentFocusListeners = new Set<() => void>();

export function requestCommentFocus(postId: string): void {
  commentFocusPostId = postId;
  for (const listener of [...commentFocusListeners]) {
    listener();
  }
}

function subscribeCommentFocus(listener: () => void): () => void {
  commentFocusListeners.add(listener);
  return () => {
    commentFocusListeners.delete(listener);
  };
}

/** Whether this post's composer is asked to take the focus: the page may stand open before it is. */
export function useCommentFocusAsked(postId: string): boolean {
  const asked = (): boolean => commentFocusPostId === postId;
  return useSyncExternalStore(subscribeCommentFocus, asked, asked);
}

/** True once when the kept request names this post, which clears it; false otherwise. */
export function takeCommentFocus(postId: string): boolean {
  if (commentFocusPostId !== postId) {
    return false;
  }
  commentFocusPostId = null;
  return true;
}

/** Restores every module default. Called by tests. */
export function resetPendingAction(): void {
  setPendingActionResult(null);
  commentFocusPostId = null;
  atSignIn = false;
}
