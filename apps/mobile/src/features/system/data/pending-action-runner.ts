// D-1088: finishes, once, what a person pressed before they had an account. Every write it sends is one
// the API answers the same way twice (a follow, a bookmark, a like, an offer of help). A Run is never
// sent from here: the question opens for the office, as at any other press on Run.
import type { Me } from '@citizenrun/shared';
import { onlineManager } from '@tanstack/react-query';
import type { QueryClient } from '@tanstack/react-query';

import { currentPath, navigateTo, replaceWith } from '@/lib/navigation';
import {
  dropPendingAction,
  keepPendingActionFor,
  keptPendingAction,
  pageOfAction,
  requestCommentFocus,
  returnPathOf,
  setPendingActionResult,
} from '@/lib/pending-action';
import type { PendingAction, PendingActionRecord, ReturnOptions } from '@/lib/pending-action';
import { holdSession } from '@/lib/session-generation';
import { getSessionPresence } from '@/lib/session-state';
import type { Href } from '@/lib/view-models/common.types';
import { attempt, failureCode } from '@/lib/view-models/query';
import { links } from '@/platform/links';

import type { PerformOutcome } from './pending-action-perform';

const loadCode = () => attempt(() => import('./pending-action-perform'));

/** Loads the code of a kept press ahead, while the person signs in; one that fails says nothing. */
export function prepareKeptAction(): void {
  if (keptPendingAction() !== null) {
    void loadCode();
  }
}

/** Holds on to the person who is here now; the answer says whether they still are, in the same session. */
function holdPerson(): () => boolean {
  const isSameSession = holdSession();
  return () => isSameSession() && getSessionPresence() === 'present';
}

/**
 * Does it with the code that can, which loads for this press; a file that does not come is its failure.
 * Null when the person has gone by the time it is here: nothing is done in the session of the next one.
 */
async function carryOut(
  record: PendingActionRecord,
  path: Href,
  from: string,
  client: QueryClient,
  isStillHere: () => boolean,
): Promise<PerformOutcome | null> {
  const code = await loadCode();
  if (!isStillHere()) {
    return null;
  }
  return code.ok
    ? code.value.perform(record, path, from, client)
    : { ok: false, code: failureCode(code.failure) };
}

const OPENS_ITS_PAGE: ReadonlySet<PendingAction['kind']> = new Set([
  'comment',
  'message',
  'run',
  'discuss_office',
  'discuss_person',
]);

// The person whose press is being done. One who has gone holds up nobody else.
let running: (() => boolean) | null = null;
// The kept press whose code is on its way, by the instant it was made.
let loadingFor: string | null = null;

function stopLoading(record: PendingActionRecord): void {
  if (loadingFor === record.savedAt) {
    loadingFor = null;
  }
}

/** Does a press, or does it again, for the person who is here as it is called. */
async function finish(
  record: PendingActionRecord,
  path: Href,
  client: QueryClient,
  from: string = currentPath(),
): Promise<void> {
  if (running?.() === true) {
    return;
  }
  const isStillHere = holdPerson();
  running = isStillHere;
  setPendingActionResult(null);
  const outcome = await carryOut(record, path, from, client, isStillHere).finally(() => {
    if (running === isStillHere) {
      running = null;
    }
  });
  // The session ended while the request ran: nothing is shown and nothing opens.
  if (outcome === null || !isStillHere() || (!outcome.ok && outcome.code === 'unauthenticated')) {
    return;
  }
  const { action } = record;
  const onDismiss = (): void => {
    setPendingActionResult(null);
  };
  const onRetry = tryAgain(isStillHere, () => finish(record, path, client));
  if (!outcome.ok) {
    setPendingActionResult({
      action,
      status: 'failed',
      errorCode: outcome.code,
      onRetry,
      onDismiss,
    });
    return;
  }
  // A comment, a message and a chat are finished by the page they open, and a Run by the question, so
  // they report nothing.
  if (!OPENS_ITS_PAGE.has(action.kind)) {
    setPendingActionResult({ action, status: 'done', errorCode: null, onRetry, onDismiss });
  }
  if (outcome.opens !== null) {
    navigateTo(outcome.opens);
  }
}

/** "Try again", which does nothing for whoever comes after the person it was said to. */
function tryAgain(isStillHere: () => boolean, again: () => Promise<void>): () => void {
  return () => {
    if (isStillHere()) {
      void again();
    } else {
      setPendingActionResult(null);
    }
  };
}

/** A person cannot follow, message or help themselves: the press was made on the account they signed in to. */
function isOwnAccount(action: PendingAction, me: Me): boolean {
  return 'userId' in action && action.userId === me.id;
}

/**
 * Runs the kept press of a person who has landed: signed in, set up, and past sign-in and onboarding.
 * It stays kept until its code is here: a release that goes out during sign-in takes the file away, and
 * the page that then loads again finds the press. Once it is known how it ended nothing stays kept, so
 * that it never starts again by itself.
 */
export async function runPendingAction(me: Me, client: QueryClient): Promise<void> {
  const record = keptPendingAction();
  if (record === null || loadingFor === record.savedAt) {
    return;
  }
  // The page loaded again while it was being done for somebody else, or it is about this very account.
  const isOthers = record.person !== undefined && record.person !== me.id;
  if (isOthers || isOwnAccount(record.action, me)) {
    dropPendingAction();
    return;
  }
  // Onboarding can end on another page than the one the press was made on.
  const path = returnPathOf(record.action, record.from);
  const from = currentPath();
  if (from !== path) {
    replaceWith(path);
  }
  // The page it opens finishes a comment, so no code is needed.
  if (record.action.kind === 'comment') {
    dropPendingAction();
    requestCommentFocus(record.action.postId);
    return;
  }
  loadingFor = record.savedAt;
  keepPendingActionFor(record, me.id);
  const isStillHere = holdPerson();
  let code = await loadCode();
  if (!code.ok) {
    code = await loadCode();
  }
  // Another press is kept by now, or none.
  if (keptPendingAction()?.savedAt !== record.savedAt) {
    stopLoading(record);
    return;
  }
  // Who pressed is not here any more.
  if (!isStillHere()) {
    stopLoading(record);
    dropPendingAction();
    return;
  }
  // The page is loaded again only where the press left the person: elsewhere they may be writing.
  const here = currentPath();
  const hasStayed = here === path || here === from;
  if (!code.ok && hasStayed && onlineManager.isOnline() && links.reloadOnce('chunk_error')) {
    // This page runs on until the new one answers: the press stays marked, so it does not start again.
    return;
  }
  stopLoading(record);
  dropPendingAction();
  if (code.ok) {
    await finish(record, path, client, from);
    return;
  }
  setPendingActionResult({
    action: record.action,
    status: 'failed',
    errorCode: failureCode(code.failure),
    onRetry: tryAgain(isStillHere, () => finish(record, path, client)),
    onDismiss: () => {
      setPendingActionResult(null);
    },
  });
}

/**
 * Runs a press of a person who has an account, where they stand: nothing is kept, and only an action
 * that is a page of its own opens one. `me` is null while the person's own record still loads.
 */
export async function runActionNow(
  action: PendingAction,
  back: ReturnOptions,
  me: Me | null,
  client: QueryClient,
): Promise<void> {
  if (me !== null && isOwnAccount(action, me)) {
    return;
  }
  if (action.kind === 'comment') {
    requestCommentFocus(action.postId);
    const page = pageOfAction(action);
    if (currentPath() !== page) {
      navigateTo(page);
    }
    return;
  }
  await finish(
    { action, from: back.from ?? 'page', savedAt: new Date().toISOString() },
    currentPath(),
    client,
  );
}

/** Allows the next run. Called by tests. */
export function resetPendingActionRunner(): void {
  running = null;
  loadingFor = null;
}
