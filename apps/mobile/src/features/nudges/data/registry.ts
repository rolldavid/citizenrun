import { routeClassOf } from '@citizenrun/shared';
import type { NudgeId } from '@citizenrun/shared';

import { safeInternalPath } from '@/lib/navigation';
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

/** Rule 6 (PC6B-36): never on an auth, onboarding or dev route. */
export function nudgesAllowedOn(pathname: string): boolean {
  const routeClass = routeClassOf(pathname);
  return (
    routeClass !== 'auth' &&
    routeClass !== 'return' &&
    routeClass !== 'onboarding' &&
    routeClass !== 'dev'
  );
}

/** Rule 5: synchronous, no I/O; asks for a nudge that follows an action. */
export function requestNudge(id: InlineNudgeId, path: string): void {
  if (!links.appOffered) {
    return;
  }
  const state = visit();
  if (state.shown.has(id)) {
    return;
  }
  state.pending.set(id, safeInternalPath(path));
  notifyVisit();
}

/** Rule 3: a dismissed id stays quiet while its key is present; nothing shows before the store has loaded. */
function dismissedOrUnknown(id: InlineNudgeId): boolean {
  const read = readStored(`nudge:dismissed:${id}`);
  return !read.hydrated || read.value !== null;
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
  if (!state.pending.has(id) && !ownsId) {
    return false;
  }
  if (state.shown.has(id) && !ownsId) {
    return false;
  }
  return !state.displayedOnPath.has(pathname) || ownsId;
}

/** Moves an id's pending path to its claimed path; the button opens it from then on. */
function takeButtonPath(id: InlineNudgeId): string {
  const state = visit();
  const pending = state.pending.get(id);
  if (pending !== undefined) {
    state.pending.delete(id);
    state.claimedPaths.set(id, pending);
    return pending;
  }
  return state.claimedPaths.get(id) ?? '/';
}

/** Displays the id in this slot; the path its button opens, or null when another slot has it. */
export function claimNudge(id: InlineNudgeId, pathname: string, holder: symbol): string | null {
  const state = visit();
  // Rules 1 and 2: an id another slot instance has shown this visit is not displayed again.
  const owner = state.holders.get(id);
  if (owner !== undefined && owner !== holder) {
    return null;
  }
  // A new holder records nudge_shown; the same holder again (a remount) records nothing.
  if (state.holders.get(id) !== holder && !state.shown.has(id)) {
    state.shown.add(id);
    state.holders.set(id, holder);
    queueNudgeEvent('nudge_shown', id);
  }
  state.displayedOnPath.set(pathname, id);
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
  return state.claimedPaths.get(id) ?? null;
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
