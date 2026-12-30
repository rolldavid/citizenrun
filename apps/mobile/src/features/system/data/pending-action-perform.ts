// What a kept press does, apart from the runner that every page loads: it brings the operations of
// five parts of the API, and only a press made before there was an account needs them.
import type { DiscussionState, ErrorCode, FollowChat, UserProfile } from '@citizenrun/shared';
import {
  bookmarkOffice,
  changeIssues,
  followOffice,
  followPerson,
  followUser,
  getUser,
  getOffice,
  getPerson,
  offerHelp,
} from '@citizenrun/shared/api';
import type { QueryClient } from '@tanstack/react-query';

import { dmPath, newDmPath } from '@/lib/chat-paths';
import { discussionPath, openDiscussion } from '@/lib/discuss';
import type { DiscussionSubject } from '@/lib/discuss';
import { reportFollow } from '@/lib/follow-notices';
import { currentPath } from '@/lib/navigation';
import type { PendingAction, PendingActionRecord } from '@/lib/pending-action';
import { askToRun } from '@/lib/run-request';
import { holdSession } from '@/lib/session-generation';
import { getSessionPresence } from '@/lib/session-state';
import { rememberRecipient } from '@/lib/share-handoff';
import type { Href } from '@/lib/view-models/common.types';
import { attempt, failureCode } from '@/lib/view-models/query';
import { runStateFor } from '@/lib/view-models/run-state';

/** `isTold`: the person has already been told what the press came to. */
export type PerformOutcome =
  { ok: true; opens: string | null; isTold?: boolean } | { ok: false; code: ErrorCode };

/** The write of an action, or null for one that only opens a page. */
function writeOf(action: PendingAction): (() => Promise<unknown>) | null {
  switch (action.kind) {
    case 'follow_office':
      return () => followOffice(action.officeId);
    case 'bookmark_office':
      return () => bookmarkOffice(action.officeId);
    case 'follow_person':
      return () => followPerson(action.personId);
    case 'follow_user':
      return () => followUser(action.userId);
    case 'like_issue':
      // Names the one issue: what else the account likes stays as it is.
      return () => changeIssues({ changes: [{ issueId: action.issueId, liked: true }] });
    case 'message':
    case 'help':
    case 'run':
    case 'discuss_office':
    case 'discuss_person':
      return null;
  }
}

// What a follow says of a chat that the person is in, comes into, or would have to do something about.
const TELLS_OF_CHAT: ReadonlySet<DiscussionState> = new Set([
  'joined',
  'pending',
  'full',
  'chat_limit',
  'left',
]);

/** The answer of a follow of an office or a person; another write answers with no chat. */
function tellsOfChat(response: unknown): boolean {
  const { chat } = (response ?? {}) as { chat?: FollowChat };
  return chat !== undefined && TELLS_OF_CHAT.has(chat.state);
}

/** The thread with a person who may be messaged; the API alone says who may. */
async function openThread(action: { userId: string; handle: string }): Promise<PerformOutcome> {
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
  return { ok: true, opens: newDmPath(profile.id) };
}

type DiscussAction = Extract<PendingAction, { kind: 'discuss_office' | 'discuss_person' }>;

/** The office or person of the press as their public page has them now; a failure's code without one. */
async function subjectNow(action: DiscussAction): Promise<DiscussionSubject | ErrorCode> {
  const { slug } = action;
  if (action.kind === 'discuss_office') {
    const read = await attempt(() => getOffice(slug));
    if (!read.ok) return failureCode(read.failure);
    const { id, title } = read.value;
    return id === action.officeId
      ? { kind: 'office', id, slug: read.value.slug, name: title, place: null }
      : 'not_found';
  }
  const read = await attempt(() => getPerson(slug));
  if (!read.ok) return failureCode(read.failure);
  const { id, name } = read.value;
  return id === action.personId
    ? { kind: 'person', id, slug: read.value.slug, name, place: null }
    : 'not_found';
}

/**
 * Joins the chat that was asked for and opens it over the page of the press. A chat the person once
 * left waits for their own press. `isWanted` ends as they go to another page: nothing opens over that.
 */
async function joinDiscussion(
  action: DiscussAction,
  isWanted: () => boolean,
  client: QueryClient,
): Promise<PerformOutcome> {
  const subject = await subjectNow(action);
  if (typeof subject === 'string') {
    return { ok: false, code: subject };
  }
  const outcome = await openDiscussion(subject, { isWanted });
  if (!isWanted() && outcome.status !== 'joined') {
    return { ok: true, opens: null };
  }
  switch (outcome.status) {
    case 'joined':
      void client.invalidateQueries();
      return { ok: true, opens: null };
    // Its own page says that they left it, and offers to come back.
    case 'left_before':
      void client.invalidateQueries();
      return {
        ok: true,
        opens: outcome.roomId === undefined ? null : discussionPath(outcome.roomId),
      };
    case 'full':
      return { ok: false, code: 'group_full' };
    // The page that opened says that discussions are not open.
    case 'paused':
      return { ok: true, opens: null };
    case 'unavailable':
      return { ok: false, code: 'forbidden' };
    case 'signIn':
      return { ok: false, code: 'unauthenticated' };
    case 'failed':
      return { ok: false, code: outcome.code };
  }
}

/** Offers help. The thread opens with the first message already sent; with no thread the page stays. */
async function sendHelp(userId: string, client: QueryClient): Promise<PerformOutcome> {
  const sent = await attempt(() => offerHelp(userId));
  if (!sent.ok) {
    return { ok: false, code: failureCode(sent.failure) };
  }
  const { conversationId } = sent.value;
  await client.invalidateQueries();
  return {
    ok: true,
    opens: conversationId === null ? null : dmPath(conversationId),
  };
}

/** Whether the person stands where the press left them: the page they were on the way to, or `from`. */
function isOnPage(path: Href, from: string): boolean {
  const here = currentPath();
  return here === path || here === from;
}

/**
 * Asks about a Run on `path`, the page the person is on the way to, or on `from`, where they stood. An office they run for
 * already asks nothing: its plan opens.
 */
async function askAboutRun(
  slug: string,
  path: Href,
  from: string,
  client: QueryClient,
): Promise<PerformOutcome> {
  const isSameSession = holdSession();
  const read = await attempt(() => getOffice(slug));
  if (!read.ok) {
    return { ok: false, code: failureCode(read.failure) };
  }
  // The answer to the visitor said "not running" of everything; each screen reads it again.
  void client.invalidateQueries();
  if (!isSameSession() || getSessionPresence() !== 'present') {
    return { ok: true, opens: null };
  }
  // Nothing opens over another page, nor when they come back later.
  if (!isOnPage(path, from)) {
    return { ok: true, opens: null };
  }
  const office = read.value;
  const { runState } = runStateFor(office, true);
  if (runState === 'running') {
    return { ok: true, opens: `/office/${office.slug}/run` };
  }
  // Where running is not open the page says why, and there is nothing to ask.
  if (runState !== 'unavailable') {
    askToRun({ office, path, openPlan: true, onRan: null });
  }
  return { ok: true, opens: null };
}

/**
 * Does what a kept press asked for: the write itself, or the page it opens. `from` is the page that
 * stood open before this code was asked for.
 */
export async function perform(
  record: PendingActionRecord,
  path: Href,
  from: string,
  client: QueryClient,
): Promise<PerformOutcome> {
  const { action } = record;
  if (action.kind === 'run') {
    return askAboutRun(action.slug, path, from, client);
  }
  if (action.kind === 'message') {
    return openThread(action);
  }
  if (action.kind === 'discuss_office' || action.kind === 'discuss_person') {
    return joinDiscussion(action, () => isOnPage(path, from), client);
  }
  if (action.kind === 'help') {
    return sendHelp(action.userId, client);
  }
  const write = writeOf(action);
  if (write === null) {
    return { ok: true, opens: null };
  }
  const isStillHere = holdSession();
  const sent = await attempt(write);
  if (!sent.ok) {
    return { ok: false, code: failureCode(sent.failure) };
  }
  const response = sent.value;
  // What was read before sign-in says "not followed" of everything; each screen reads it again.
  await client.invalidateQueries();
  // The same words as at any other follow: who is in a chat now hears it, with the way there.
  const isTold = tellsOfChat(response);
  if (isTold) {
    reportFollow({ following: true, response, isStillHere, onUndo: () => undefined });
  }
  return { ok: true, opens: null, isTold };
}
