// D-1088: finishes, once, what a person pressed before they had an account. Every write it sends is one
// the API answers the same way twice (a follow, a bookmark, a like, an offer of help, a Run that is
// already open).
import type { ErrorCode, Me, UserProfile } from '@citizenrun/shared';
import {
  bookmarkOffice,
  followOffice,
  followPerson,
  followUser,
  getUser,
  likePost,
  offerHelp,
  runForOffice,
} from '@citizenrun/shared/api';
import type { QueryClient } from '@tanstack/react-query';

import { currentPath, navigateTo, replaceWith } from '@/lib/navigation';
import {
  pageOfAction,
  requestCommentFocus,
  returnPathOf,
  setPendingActionResult,
  takePendingAction,
} from '@/lib/pending-action';
import type { PendingAction, PendingActionRecord, ReturnOptions } from '@/lib/pending-action';
import { getSessionPresence } from '@/lib/session-state';
import { rememberRecipient } from '@/lib/share-handoff';
import { attempt, failureCode } from '@/lib/view-models/query';

type Outcome = { ok: true; opens: string | null } | { ok: false; code: ErrorCode };

/** The write of an action, or null for one that only opens a page. */
function writeOf(action: PendingAction): (() => Promise<unknown>) | null {
  switch (action.kind) {
    case 'run':
      // An empty body, as every Run sends.
      return () => runForOffice(action.officeId, {});
    case 'follow_office':
      return () => followOffice(action.officeId);
    case 'bookmark_office':
      return () => bookmarkOffice(action.officeId);
    case 'follow_person':
      return () => followPerson(action.personId);
    case 'follow_user':
      return () => followUser(action.userId);
    case 'like_post':
      return () => likePost(action.postId);
    case 'comment':
    case 'message':
    case 'help':
      return null;
  }
}

/** The thread with a person who may be messaged; the API alone says who may. */
async function openThread(action: { userId: string; handle: string }): Promise<Outcome> {
  const read = await attempt(() => getUser(action.handle));
  if (!read.ok) {
    return { ok: false, code: failureCode(read.failure) };
  }
  const profile: UserProfile = read.value;
  // The handle may have passed to someone else since the press.
  if (profile.id !== action.userId) {
    return { ok: false, code: 'not_found' };
  }
  if (!profile.canMessage) {
    return { ok: false, code: 'forbidden' };
  }
  rememberRecipient({
    id: profile.id,
    handle: profile.handle,
    name: profile.name,
    avatar: profile.avatar,
    claimedPerson: profile.claimedPerson,
    viewer: profile.viewer,
  });
  return { ok: true, opens: `/messages/to-${profile.id}` };
}

/** Offers help. The thread opens with the first message already sent; with no thread the page stays. */
async function sendHelp(userId: string, client: QueryClient): Promise<Outcome> {
  const sent = await attempt(() => offerHelp(userId));
  if (!sent.ok) {
    return { ok: false, code: failureCode(sent.failure) };
  }
  const { conversationId } = sent.value;
  await client.invalidateQueries();
  return {
    ok: true,
    opens: conversationId === null ? null : `/messages/${conversationId}`,
  };
}

async function perform(record: PendingActionRecord, client: QueryClient): Promise<Outcome> {
  const { action, from } = record;
  if (action.kind === 'message') {
    return openThread(action);
  }
  if (action.kind === 'help') {
    return sendHelp(action.userId, client);
  }
  const write = writeOf(action);
  if (write === null) {
    return { ok: true, opens: null };
  }
  const sent = await attempt(write);
  if (!sent.ok) {
    return { ok: false, code: failureCode(sent.failure) };
  }
  // What was read before sign-in says "not followed" of everything; each screen reads it again.
  await client.invalidateQueries();
  // As a Run on the office's own page does, the plan opens.
  return {
    ok: true,
    opens: action.kind === 'run' && from === 'page' ? `/office/${action.slug}/run` : null,
  };
}

let running = false;

async function finish(record: PendingActionRecord, client: QueryClient): Promise<void> {
  if (running) {
    return;
  }
  running = true;
  setPendingActionResult(null);
  const outcome = await perform(record, client).finally(() => {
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
    void finish(record, client);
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
  // A comment and a message are finished by the page they open, so they report nothing.
  if (action.kind !== 'comment' && action.kind !== 'message') {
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

/** Runs the kept press of a person who has landed: signed in, set up, and past sign-in and onboarding. */
export async function runPendingAction(me: Me, client: QueryClient): Promise<void> {
  const record = takePendingAction();
  if (record === null || isOwnAccount(record.action, me)) {
    return;
  }
  if (record.action.kind === 'comment') {
    requestCommentFocus(record.action.postId);
  }
  // Onboarding can end on another page than the one the press was made on.
  const path = returnPathOf(record.action, record.from);
  if (currentPath() !== path) {
    replaceWith(path);
  }
  await finish(record, client);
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
  await finish({ action, from: back.from ?? 'page', savedAt: new Date().toISOString() }, client);
}

/** Allows the next run. Called by tests. */
export function resetPendingActionRunner(): void {
  running = false;
}
