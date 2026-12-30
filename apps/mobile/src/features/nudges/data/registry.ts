import { routeClassOf } from '@citizenrun/shared';
import type { NudgeId } from '@citizenrun/shared';

import { CHATS_PATH } from '@/lib/chat-paths';
import { safeInternalPath } from '@/lib/navigation';
import { hasAsked, noteAsked } from '@/lib/one-question';
import { getViewerPresence } from '@/lib/viewer';
import { links } from '@/platform/links';
import { storage } from '@/platform/storage';

import type { InlineNudgeId } from '../view-models/nudge.types';

import { isAppBarShowing } from './app-bar';
import { queueNudgeEvent, sendNudgeClick } from './events';
import { getAppTarget } from './get-app-target';
import type { GetAppTarget } from './get-app-target';
import { readStored } from './storage-read';
import { notifyVisit, visit } from './visit-state';
import type { AfterNudgeId } from './visit-state';

const AFTER_IDS: ReadonlySet<string> = new Set(['after_run', 'after_follow_office']);

function isAfterId(id: InlineNudgeId): id is AfterNudgeId {
  return AFTER_IDS.has(id);
}

/** The path the button of a nudge with a fixed screen opens. */
const FIXED_PATHS: Readonly<Record<Exclude<InlineNudgeId, AfterNudgeId>, string>> = {
  messages_inbox: CHATS_PATH,
  activity_empty: '/activity',
};

/** Rule 6 (PC6B-36): never on an auth, onboarding or dev route. */
export function nudgesAllowedOn(pathname: string): boolean {
  const routeClass = routeClassOf(pathname);
  return routeClass !== 'auth' && routeClass !== 'onboarding' && routeClass !== 'dev';
}

/** Rule 5: synchronous, no I/O; asks for a nudge that follows an action. */
export function requestNudge(id: AfterNudgeId, path: string): void {
  if (!links.appOffered) {
    return;
  }
  const state = visit();
  if (id === 'after_follow_office') {
    if (state.followRequested) {
      return;
    }
    state.followRequested = true;
  }
  if (state.shown.has(id)) {
    return;
  }
  state.pending.set(id, safeInternalPath(path));
  notifyVisit();
}

/** Whether an action has asked for this nudge and no slot has shown it yet. */
export function isNudgeAsked(id: AfterNudgeId): boolean {
  return visit().pending.has(id);
}

/** Rule 3: a dismissed id stays quiet while its key is present; nothing shows before the store has loaded. */
function dismissedOrUnknown(id: InlineNudgeId): boolean {
  const read = readStored(`nudge:dismissed:${id}`);
  return !read.hydrated || read.value !== null;
}

/**
 * Whether the id is the visit's one question. The run plan's is not: it is a part of the plan of
 * somebody who has just decided to run, whatever was asked before.
 */
function isQuestion(id: InlineNudgeId): boolean {
  return id !== 'after_run';
}

/** Whether this slot instance may display the id on this pathname now (rules 1 to 4 and 6). */
export function canDisplayNudge(
  id: InlineNudgeId,
  pathname: string,
  eligible: boolean,
  holder: symbol,
): boolean {
  const state = visit();
  const ownsId = state.holders.get(id) === holder;
  if (!links.appOffered || !nudgesAllowedOn(pathname)) {
    return false;
  }
  // Rule 4: a request made while the bar shows stays pending and is not counted as shown.
  if (isAppBarShowing() || dismissedOrUnknown(id) || !eligible) {
    return false;
  }
  if (isAfterId(id) && !state.pending.has(id) && !ownsId) {
    return false;
  }
  if (((isQuestion(id) && hasAsked()) || state.shown.has(id)) && !ownsId) {
    return false;
  }
  const displayed = state.displayedOnPath.get(pathname);
  return displayed === undefined || (displayed === id && ownsId);
}

/** Moves an "after" id's pending path to its claimed path; the button opens it from then on. */
function takeButtonPath(id: InlineNudgeId): string {
  if (!isAfterId(id)) {
    return FIXED_PATHS[id];
  }
  const state = visit();
  const pending = state.pending.get(id);
  if (pending !== undefined) {
    state.pending.delete(id);
    state.claimedPaths.set(id, pending);
    return pending;
  }
  return state.claimedPaths.get(id) ?? '/';
}

/** Displays the id in this slot; the path its button opens, or null when rule 1 refuses it. */
export function claimNudge(id: InlineNudgeId, pathname: string, holder: symbol): string | null {
  const state = visit();
  const displayed = state.displayedOnPath.get(pathname);
  if (displayed !== undefined && (displayed !== id || state.holders.get(id) !== holder)) {
    return null;
  }
  // Rule 2: an id another slot instance has shown this visit is not displayed again.
  const owner = state.holders.get(id);
  if (owner !== undefined ? owner !== holder : isQuestion(id) && hasAsked()) {
    return null;
  }
  // A new holder records nudge_shown; the same holder again (a remount) records nothing.
  if (state.holders.get(id) !== holder && !state.shown.has(id)) {
    state.shown.add(id);
    state.holders.set(id, holder);
    queueNudgeEvent('nudge_shown', id);
  }
  state.displayedOnPath.set(pathname, id);
  if (isQuestion(id)) {
    noteAsked();
  }
  const path = takeButtonPath(id);
  notifyVisit();
  return path;
}

/** The path the button opens while this slot instance displays the id on this pathname; null otherwise. */
export function displayedNudgePath(
  id: InlineNudgeId,
  pathname: string,
  holder: symbol,
): string | null {
  const state = visit();
  if (state.displayedOnPath.get(pathname) !== id || state.holders.get(id) !== holder) {
    return null;
  }
  return isAfterId(id) ? (state.claimedPaths.get(id) ?? null) : FIXED_PATHS[id];
}

/** On unmount: frees the pathname. The id stays shown for the visit (rule 2). */
export function releaseNudge(id: InlineNudgeId, pathname: string, holder: symbol): void {
  const state = visit();
  if (state.displayedOnPath.get(pathname) === id && state.holders.get(id) === holder) {
    state.displayedOnPath.delete(pathname);
    notifyVisit();
  }
}

/** Rule 3: the close button. */
export function dismissNudge(id: InlineNudgeId, pathname: string, holder: symbol): void {
  storage.set(`nudge:dismissed:${id}`, new Date().toISOString());
  releaseNudge(id, pathname, holder);
  queueNudgeEvent('nudge_dismissed', id);
  notifyVisit();
}

/** Rule 4: the card shows once the bar is closed. */
export function isGetAppCardVisible(): boolean {
  return links.appOffered && !isAppBarShowing();
}

/** The card's nudge_shown, once per visit. */
export function markGetAppCardShown(): void {
  const state = visit();
  if (state.cardShownRecorded) {
    return;
  }
  state.cardShownRecorded = true;
  state.shown.add('right_rail');
  queueNudgeEvent('nudge_shown', 'right_rail');
}

/** A press of "Get the app" or "Open in app": records the click, follows a link target and returns the target. */
export function openGetApp(source: NudgeId | 'bar', path: string): GetAppTarget | null {
  const target = getAppTarget(path);
  if (target === null) {
    return null;
  }
  if (getViewerPresence() === 'signedIn') {
    // The bar has no nudge id; its use is not recorded for a signed-in viewer.
    if (source !== 'bar') {
      sendNudgeClick(source);
    }
  } else {
    // E-WEB-34 (D-530): the bar's click counts with the footer's.
    links.sendBeacon('public_page', target.device);
  }
  if (target.kind === 'link') {
    links.followAppTarget(target);
  }
  return target;
}
