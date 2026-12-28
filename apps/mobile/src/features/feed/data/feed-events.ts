import { ApiError, ApiResponseBodyError, apiResponseStatus, newId } from '@citizenrun/shared';
import { recordFeedEvents } from '@citizenrun/shared/api';
import type { RecordFeedEventsBody } from '@citizenrun/shared/api';
import { useEffect } from 'react';
import { AppState } from 'react-native';

import { setFeedEventSink } from '@/lib/navigation';
import type { FeedOrigin } from '@/lib/navigation';

import { takeBatch } from './feed-event-batch';
import type { FeedEventInput, QueuedFeedEvent } from './feed-event-batch';
import { FEED_EVENT_TRACKING } from './feed-event-constants';

export type AppStateName = 'active' | 'background' | 'inactive';
export type SendOutcome = 'ok' | 'retry' | 'drop';
export type FeedEventTrackerDeps = {
  send: (body: RecordFeedEventsBody, options: { keepalive: boolean }) => Promise<SendOutcome>;
  now: () => number;
  newSessionId: () => string;
  subscribeAppState: (listener: (state: AppStateName) => void) => () => void;
};
export type FeedEventTracker = {
  /** Queues one event: an action on a feed item, or one taken on a page opened from one. */
  record(input: FeedEventInput): void;
  /** The items at least half visible now (C-List's onVisibleChange, mapped to their origins by Home). */
  visibleChanged(visible: readonly (FeedOrigin & { id: string })[]): void;
  /** Sends at most one batch; the send starts before this function first awaits. */
  flush(reason: 'interval' | 'background'): Promise<void>;
  start(): void;
  stop(): void;
  currentSessionId(): string;
};

type Span = { target: FeedOrigin; since: number; timer: ReturnType<typeof setTimeout> };

const T = FEED_EVENT_TRACKING;

function originOf(input: FeedOrigin): FeedOrigin {
  return { snapshotId: input.snapshotId, position: input.position, itemKey: input.itemKey };
}

// E-FEED-02, CTL-55. Memory only: nothing is logged and nothing is stored on the device.
export function createFeedEventTracker(deps: FeedEventTrackerDeps): FeedEventTracker {
  let queue: QueuedFeedEvent[] = [];
  let sessionId = deps.newSessionId();
  let lastEventAt: number | null = null;
  let impressed = new Set<string>();
  const spans = new Map<string, Span>();
  let lastVisible: readonly (FeedOrigin & { id: string })[] = [];
  let sendTimes: number[] = [];
  let sending = false;
  let generation = 0;
  let interval: ReturnType<typeof setInterval> | null = null;
  let unsubscribeAppState: (() => void) | null = null;
  let unregisterSink: (() => void) | null = null;
  let started = false;
  let active = false;

  // E-FEED-02: a feed session ends after 30 minutes with no event.
  function renewIfIdle(now: number): void {
    if (lastEventAt !== null && now - lastEventAt > T.sessionIdleMs) {
      sessionId = deps.newSessionId();
      impressed = new Set<string>();
    }
  }

  function trimQueue(): void {
    if (queue.length > T.maxQueuedEvents) {
      queue = queue.slice(queue.length - T.maxQueuedEvents);
    }
  }

  function record(input: FeedEventInput): void {
    const now = deps.now();
    renewIfIdle(now);
    lastEventAt = now;
    const value =
      input.event === 'dwell'
        ? Math.min(Math.max(Math.round(input.value ?? 0), 0), T.maxDwellMs)
        : null;
    queue.push({ ...originOf(input), event: input.event, value, sessionId });
    trimQueue();
  }

  function impress(id: string): void {
    const span = spans.get(id);
    if (span === undefined) {
      return;
    }
    renewIfIdle(deps.now());
    if (impressed.has(id)) {
      return;
    }
    record({ ...span.target, event: 'impression', value: null });
    impressed.add(id);
  }

  function endSpan(id: string, now: number): void {
    const span = spans.get(id);
    if (span === undefined) {
      return;
    }
    clearTimeout(span.timer);
    const length = now - span.since;
    if (length >= T.impressionMs) {
      impress(id);
      record({ ...span.target, event: 'dwell', value: length });
    }
    spans.delete(id);
  }

  function endEverySpan(now: number): void {
    for (const id of [...spans.keys()]) {
      endSpan(id, now);
    }
  }

  function visibleChanged(visible: readonly (FeedOrigin & { id: string })[]): void {
    lastVisible = visible;
    if (!active) {
      return;
    }
    const now = deps.now();
    const ids = new Set(visible.map((target) => target.id));
    for (const id of [...spans.keys()]) {
      if (!ids.has(id)) {
        endSpan(id, now);
      }
    }
    for (const target of visible) {
      const { id } = target;
      if (!spans.has(id)) {
        spans.set(id, {
          target: originOf(target),
          since: now,
          timer: setTimeout(() => {
            impress(id);
          }, T.impressionMs),
        });
      }
    }
  }

  async function flush(reason: 'interval' | 'background'): Promise<void> {
    if (sending || queue.length === 0) {
      return;
    }
    const now = deps.now();
    sendTimes = sendTimes.filter((at) => at >= now - T.sendWindowMs);
    if (
      sendTimes.length >= T.maxSendsPerWindow ||
      (reason === 'interval' && sendTimes.length >= T.intervalSendsPerWindow)
    ) {
      return;
    }
    const { batch, rest } = takeBatch(queue, T.maxEventsPerBatch, T.maxSnapshotsPerBatch);
    queue = rest;
    if (batch === null) {
      return;
    }
    sending = true;
    sendTimes.push(now);
    const gen = generation;
    let outcome: SendOutcome;
    try {
      outcome = await deps.send(batch.body, { keepalive: reason === 'background' });
    } catch {
      outcome = 'retry';
    }
    if (gen !== generation) {
      return;
    }
    if (outcome === 'retry') {
      queue = [...batch.taken, ...queue];
      trimQueue();
    }
    sending = false;
  }

  function onAppState(state: AppStateName): void {
    if (state === 'active') {
      active = true;
      visibleChanged(lastVisible);
      return;
    }
    endEverySpan(deps.now());
    active = false;
    void flush('background');
  }

  function start(): void {
    if (started) {
      return;
    }
    started = true;
    active = true;
    interval = setInterval(() => {
      void flush('interval');
    }, T.flushIntervalMs);
    unsubscribeAppState = deps.subscribeAppState(onAppState);
    unregisterSink = setFeedEventSink((origin, event) => {
      record({ ...origin, event, value: null });
    });
  }

  function stop(): void {
    if (interval !== null) {
      clearInterval(interval);
      interval = null;
    }
    for (const span of spans.values()) {
      clearTimeout(span.timer);
    }
    unsubscribeAppState?.();
    unsubscribeAppState = null;
    unregisterSink?.();
    unregisterSink = null;
    spans.clear();
    lastVisible = [];
    impressed = new Set<string>();
    queue = [];
    sendTimes = [];
    sending = false;
    generation += 1;
    sessionId = deps.newSessionId();
    lastEventAt = null;
    started = false;
    active = false;
  }

  return {
    record,
    visibleChanged,
    flush,
    start,
    stop,
    currentSessionId: () => sessionId,
  };
}

// E-FEED-02: a batch that got a response is not sent again, but for the two that store nothing: 429,
// and 503 `unavailable` (the rows were held for too long). No response at all is a network failure.
// These three go back to the queue.
export async function sendBatch(
  body: RecordFeedEventsBody,
  options: { keepalive: boolean },
): Promise<SendOutcome> {
  try {
    await recordFeedEvents(body, { keepalive: options.keepalive });
    return 'ok';
  } catch (error) {
    if (error instanceof ApiError) {
      const status = apiResponseStatus(error);
      const isBusy = status === 503 && error.code === 'unavailable';
      return status === 429 || isBusy ? 'retry' : 'drop';
    }
    // The generated client decodes JSON only after accepting a successful status.
    // A truncated JSON response must not replay the accepted events.
    return error instanceof ApiResponseBodyError ? 'ok' : 'retry';
  }
}

// react-native-web reports background when the page is hidden, which is when the keepalive flush goes.
function subscribeAppState(listener: (state: AppStateName) => void): () => void {
  const subscription = AppState.addEventListener('change', (state) => {
    if (state === 'active' || state === 'background' || state === 'inactive') {
      listener(state);
    }
  });
  return () => {
    subscription.remove();
  };
}

let tracker: FeedEventTracker | null = null;
let users = 0;

/** The app's one tracker; running while at least one caller is mounted (Home's view-model). */
export function useFeedEventTracker(): FeedEventTracker {
  tracker ??= createFeedEventTracker({
    send: sendBatch,
    now: Date.now,
    newSessionId: newId,
    subscribeAppState,
  });
  const current = tracker;
  useEffect(() => {
    users += 1;
    if (users === 1) {
      current.start();
    }
    return () => {
      users -= 1;
      if (users === 0) {
        current.stop();
      }
    };
  }, [current]);
  return current;
}
