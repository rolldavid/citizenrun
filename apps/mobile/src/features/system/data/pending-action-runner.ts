// D-1088: finishes, once, what a person pressed before they had an account. Every write it sends is one
// the API answers the same way twice (a follow, a bookmark, a like, an offer of help). A Run is never
// sent from here: the question opens for the office, as at any other press on Run.
import type { Me } from '@citizenrun/shared';
import { onlineManager } from '@tanstack/react-query';
import type { QueryClient } from '@tanstack/react-query';

import { currentPath, navigateTo, replaceWith } from '@/lib/navigation';
import {
  dropPendingAction,
  keptPendingAction,
  pageOfAction,
  requestCommentFocus,
  returnPathOf,
  setPendingActionResult,
  takePendingAction,
} from '@/lib/pending-action';
import type { PendingAction, PendingActionRecord, ReturnOptions } from '@/lib/pending-action';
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

/** Does it with the code that can, which loads for this press; a file that does not come is its failure. */
async function carryOut(
  record: PendingActionRecord,
  path: Href,
  from: string,
  client: QueryClient,
): Promise<PerformOutcome> {
  const code = await loadCode();
  return code.ok
    ? code.value.perform(record, path, from, client)
    : { ok: false, code: failureCode(code.failure) };
}

let running = false;
let loading = false;

async function finish(
  record: PendingActionRecord,
  path: Href,
  client: QueryClient,
  from: string = currentPath(),
): Promise<void> {
  if (running) {
    return;
  }
  running = true;
  setPendingActionResult(null);
  const outcome = await carryOut(record, path, from, client).finally(() => {
    running = false;
  });
  // The session ended while the request ran: nothing is shown and nothing opens.
  if (getSessionPresence() !== 'present' || (!outcome.ok && outcome.code === 'unauthenticated')) {
    return;
  }
  const { action } = record;
  const onDismiss = (): void => {
    setPendingActionResult(null);
  };
  const onRetry = (): void => {
    void finish(record, path, client);
  };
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
  // A comment and a message are finished by the page they open, and a Run by the question, so they
  // report nothing.
  if (action.kind !== 'comment' && action.kind !== 'message' && action.kind !== 'run') {
    setPendingActionResult({ action, status: 'done', errorCode: null, onRetry, onDismiss });
  }
  if (outcome.opens !== null) {
    navigateTo(outcome.opens);
  }
}

/** A person cannot follow, message or help themselves: the press was made on the account they signed in to. */
function isOwnAccount(action: PendingAction, me: Me): boolean {
  return 'userId' in action && action.userId === me.id;
}

/**
 * Runs the kept press of a person who has landed: signed in, set up, and past sign-in and onboarding.
 * It stays kept until its code is here: a release that goes out during sign-in takes the file away, and
 * the page that then loads again finds the press.
 */
export async function runPendingAction(me: Me, client: QueryClient): Promise<void> {
  const record = keptPendingAction();
  if (record === null || loading) {
    return;
  }
  if (isOwnAccount(record.action, me)) {
    dropPendingAction();
    return;
  }
  if (record.action.kind === 'comment') {
    requestCommentFocus(record.action.postId);
  }
  // Onboarding can end on another page than the one the press was made on.
  const path = returnPathOf(record.action, record.from);
  const from = currentPath();
  if (from !== path) {
    replaceWith(path);
  }
  loading = true;
  const code = await loadCode();
  loading = false;
  // Who pressed is not here any more.
  if (getSessionPresence() !== 'present') {
    dropPendingAction();
    return;
  }
  if (!code.ok) {
    if (onlineManager.isOnline() && links.reloadOnce('chunk_error')) {
      return;
    }
    setPendingActionResult({
      action: record.action,
      status: 'failed',
      errorCode: failureCode(code.failure),
      onRetry: () => {
        void runPendingAction(me, client);
      },
      onDismiss: () => {
        setPendingActionResult(null);
      },
    });
    return;
  }
  if (takePendingAction() !== null) {
    await finish(record, path, client, from);
  }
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
  running = false;
  loading = false;
}
