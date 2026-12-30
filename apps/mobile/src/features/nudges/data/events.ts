import type { NudgeId, RecordAppEventsBody } from '@citizenrun/shared';
import { recordAppEvents } from '@citizenrun/shared/api';

import { getViewerPresence, onViewerPresence } from '@/lib/viewer';

/** E-ME-17: queued events are posted this long after the last one. */
export const NUDGE_EVENT_DELAY_MS = 2_000;
/** E-ME-17: at most this many events a call. */
export const NUDGE_EVENTS_PER_CALL = 20;

type NudgeEvent = RecordAppEventsBody['events'][number];

let queue: NudgeEvent[] = [];
let timer: ReturnType<typeof setTimeout> | null = null;
let stopWaiting: (() => void) | null = null;

function clearTimer(): void {
  if (timer !== null) {
    clearTimeout(timer);
    timer = null;
  }
}

/** Posts the events in calls of at most NUDGE_EVENTS_PER_CALL; a failed call is dropped (no retry, no toast, no log). */
function post(events: readonly NudgeEvent[], keepalive: boolean): void {
  for (let start = 0; start < events.length; start += NUDGE_EVENTS_PER_CALL) {
    const chunk = events.slice(start, start + NUDGE_EVENTS_PER_CALL);
    void recordAppEvents({ events: chunk }, { keepalive }).catch(() => undefined);
  }
}

function flushQueue(): void {
  timer = null;
  const events = queue;
  queue = [];
  post(events, false);
}

function startTimer(): void {
  clearTimer();
  timer = setTimeout(flushQueue, NUDGE_EVENT_DELAY_MS);
}

/** A page can show a nudge before the shell has said who is there: its events wait for that. */
function waitForViewer(): void {
  stopWaiting ??= onViewerPresence(() => {
    stopWaiting?.();
    stopWaiting = null;
    if (getViewerPresence() === 'signedIn') {
      startTimer();
    } else {
      queue = [];
    }
  });
}

/** Queues an event for a signed-in viewer; nothing is recorded for anyone else. */
function enqueue(event: NudgeEvent): void {
  const presence = getViewerPresence();
  if (presence === 'signedOut') {
    return;
  }
  queue.push(event);
  if (presence === 'signedIn') {
    startTimer();
  } else {
    waitForViewer();
  }
}

/** Queues a shown or dismissed event. */
export function queueNudgeEvent(name: 'nudge_shown' | 'nudge_dismissed', nudge: NudgeId): void {
  // Only the name and the id: never a path, an office, a handle or a time.
  enqueue({ name, nudge });
}

/** Posts the queue and the click at once, with keepalive, before the target is followed (D-570). */
export function sendNudgeClick(nudge: NudgeId): void {
  if (getViewerPresence() !== 'signedIn') {
    enqueue({ name: 'nudge_clicked', nudge });
    return;
  }
  const events = [...queue, { name: 'nudge_clicked' as const, nudge }];
  queue = [];
  clearTimer();
  post(events, true);
}

/** Drops the queued events and their timer; the visit's reset calls it. */
export function dropQueuedNudgeEvents(): void {
  queue = [];
  clearTimer();
  stopWaiting?.();
  stopWaiting = null;
}
