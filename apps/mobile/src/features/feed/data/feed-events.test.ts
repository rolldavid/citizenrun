import type { RecordFeedEventsBody } from '@citizenrun/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { reportFeedOriginEvent } from '@/lib/navigation';
import type { FeedOrigin } from '@/lib/navigation';
import { configureTestApiClient } from '@/test/api-stub';

import { createFeedEventTracker, sendBatch } from './feed-events';
import type { AppStateName, FeedEventTracker, SendOutcome } from './feed-events';

vi.mock('expo-router', async () => (await import('@/test/router-mock')).routerModule);
vi.mock('expo-constants', () => ({
  default: { expoConfig: { extra: { variant: 'development' } } },
}));

// Fixture ids: version 7 uuids made up for these tests.
const SNAPSHOT = '01900000-0000-7000-8000-000000000001';
const OFFICE_KEY = 'office:01900000-0000-7000-8000-0000000000f1';
const T0 = 1_900_000_000_000;

type SendCall = { body: RecordFeedEventsBody; keepalive: boolean };

let sends: SendCall[];
let script: (() => Promise<SendOutcome>)[];
let appStateListeners: Set<(state: AppStateName) => void>;
let sessionCount: number;
let tracker: FeedEventTracker;

function item(position: number): FeedOrigin & { id: string } {
  return {
    id: `${SNAPSHOT}:${String(position)}`,
    snapshotId: SNAPSHOT,
    position,
    itemKey: OFFICE_KEY,
  };
}

function originOf(position: number): FeedOrigin {
  return { snapshotId: SNAPSHOT, position, itemKey: OFFICE_KEY };
}

function emit(state: AppStateName): void {
  for (const listener of [...appStateListeners]) {
    listener(state);
  }
}

function sentEvents(): { event: string; position: number; value?: number | null | undefined }[] {
  return sends.flatMap((call) =>
    call.body.events.map(({ event, position, value }) =>
      value === undefined ? { event, position } : { event, position, value },
    ),
  );
}

function deferred(): { promise: Promise<SendOutcome>; resolve: (outcome: SendOutcome) => void } {
  let resolve: (outcome: SendOutcome) => void = () => undefined;
  const promise = new Promise<SendOutcome>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function follow(position: number): void {
  tracker.record({ ...originOf(position), event: 'follow', value: null });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
  sends = [];
  script = [];
  appStateListeners = new Set();
  sessionCount = 0;
  tracker = createFeedEventTracker({
    send: (body, options) => {
      sends.push({ body, keepalive: options.keepalive });
      const next = script.shift();
      return next === undefined ? Promise.resolve('ok') : next();
    },
    now: () => Date.now(),
    newSessionId: () => {
      sessionCount += 1;
      return `01900000-0000-7000-8000-${String(sessionCount).padStart(12, '0')}`;
    },
    subscribeAppState: (listener) => {
      appStateListeners.add(listener);
      return () => {
        appStateListeners.delete(listener);
      };
    },
  });
  tracker.start();
});

afterEach(() => {
  tracker.stop();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('createFeedEventTracker', () => {
  it('an impression after one continuous second', async () => {
    tracker.visibleChanged([item(0)]);
    await vi.advanceTimersByTimeAsync(999);
    await tracker.flush('background');
    expect(sends).toHaveLength(0);

    await vi.advanceTimersByTimeAsync(1);
    await tracker.flush('background');
    expect(sentEvents()).toEqual([{ event: 'impression', position: 0 }]);
  });

  it('nothing for a span under a second', async () => {
    tracker.visibleChanged([item(0)]);
    await vi.advanceTimersByTimeAsync(800);
    tracker.visibleChanged([]);
    await vi.advanceTimersByTimeAsync(5_000);
    await tracker.flush('background');
    expect(sends).toHaveLength(0);
  });

  it('one impression per item per session', async () => {
    tracker.visibleChanged([item(0)]);
    await vi.advanceTimersByTimeAsync(1_500);
    tracker.visibleChanged([]);
    tracker.visibleChanged([item(0)]);
    await vi.advanceTimersByTimeAsync(1_500);
    tracker.visibleChanged([]);
    await tracker.flush('background');
    expect(sentEvents()).toEqual([
      { event: 'impression', position: 0 },
      { event: 'dwell', position: 0, value: 1_500 },
      { event: 'dwell', position: 0, value: 1_500 },
    ]);
  });

  it('dwell is the span length', async () => {
    tracker.visibleChanged([item(0)]);
    await vi.advanceTimersByTimeAsync(4_200);
    tracker.visibleChanged([item(1)]);
    await vi.advanceTimersByTimeAsync(700_000);
    tracker.visibleChanged([]);
    // The interval flushes have sent everything already.
    await tracker.flush('background');
    const dwells = sentEvents().filter((event) => event.event === 'dwell');
    expect(dwells).toEqual([
      { event: 'dwell', position: 0, value: 4_200 },
      { event: 'dwell', position: 1, value: 600_000 },
    ]);
  });

  it('flushes every 10 seconds and not when empty', async () => {
    follow(0);
    follow(1);
    await vi.advanceTimersByTimeAsync(9_999);
    expect(sends).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(sends).toHaveLength(1);
    expect(sends[0]?.keepalive).toBe(false);
    expect(sentEvents()).toEqual([
      { event: 'follow', position: 0 },
      { event: 'follow', position: 1 },
    ]);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(sends).toHaveLength(1);
  });

  it('never more than 6 sends in 60 seconds', async () => {
    for (let tick = 1; tick <= 5; tick += 1) {
      follow(tick);
      await vi.advanceTimersByTimeAsync(10_000);
    }
    expect(sends.map((call) => call.keepalive)).toEqual([false, false, false, false, false]);

    follow(6);
    emit('background');
    expect(sends).toHaveLength(6);
    expect(sends[5]?.keepalive).toBe(true);
    await vi.advanceTimersByTimeAsync(0);

    // T0+60000 and T0+70000: six sends in the window, the first made at T0+10000.
    follow(7);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(sends).toHaveLength(6);
    await tracker.flush('background');
    expect(sends).toHaveLength(6);

    // T0+70001: the first send has left the window.
    await vi.advanceTimersByTimeAsync(1);
    await tracker.flush('background');
    expect(sends).toHaveLength(7);
    expect(sends[6]?.body.events.map((event) => event.position)).toEqual([7]);
  });

  it('background ends the spans and flushes with keepalive', () => {
    tracker.visibleChanged([item(0)]);
    vi.advanceTimersByTime(2_000);
    emit('background');
    expect(sends).toHaveLength(1);
    expect(sends[0]?.keepalive).toBe(true);
    expect(sentEvents()).toEqual([
      { event: 'impression', position: 0 },
      { event: 'dwell', position: 0, value: 2_000 },
    ]);
  });

  it('active resumes the spans without a second impression', async () => {
    tracker.visibleChanged([item(0)]);
    await vi.advanceTimersByTimeAsync(1_500);
    emit('background');
    await vi.advanceTimersByTimeAsync(5_000);
    emit('active');
    await vi.advanceTimersByTimeAsync(3_000);
    tracker.visibleChanged([]);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(sentEvents()).toEqual([
      { event: 'impression', position: 0 },
      { event: 'dwell', position: 0, value: 1_500 },
      { event: 'dwell', position: 0, value: 3_000 },
    ]);
  });

  it('visibility while in the background starts no span', async () => {
    emit('background');
    tracker.visibleChanged([item(0)]);
    await vi.advanceTimersByTimeAsync(2_000);
    await tracker.flush('background');
    expect(sends).toHaveLength(0);

    emit('active');
    await vi.advanceTimersByTimeAsync(1_000);
    await tracker.flush('background');
    expect(sentEvents()).toEqual([{ event: 'impression', position: 0 }]);
  });

  it('a session renews after 30 idle minutes', async () => {
    tracker.visibleChanged([item(0)]);
    await vi.advanceTimersByTimeAsync(1_500);
    tracker.visibleChanged([]);
    await tracker.flush('background');
    const firstSession = tracker.currentSessionId();

    await vi.advanceTimersByTimeAsync(1_800_001);
    follow(3);
    expect(tracker.currentSessionId()).not.toBe(firstSession);
    tracker.visibleChanged([item(0)]);
    await vi.advanceTimersByTimeAsync(1_000);
    await tracker.flush('background');

    expect(sends).toHaveLength(2);
    expect(sends[0]?.body.sessionId).toBe(firstSession);
    expect(sends[1]?.body.sessionId).toBe(tracker.currentSessionId());
    expect(sends[1]?.body.events.map((event) => event.event)).toEqual(['follow', 'impression']);
  });

  it('a session stays within 30 idle minutes', async () => {
    follow(0);
    await vi.advanceTimersByTimeAsync(1_800_000);
    const session = tracker.currentSessionId();
    follow(1);
    expect(tracker.currentSessionId()).toBe(session);
  });

  it('never resubmits accepted events after truncated JSON, but retries transport failures and 429s', async () => {
    configureTestApiClient();
    const fetch = vi
      .fn()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            error: { code: 'rate_limited', message: 'fixture', fields: {} },
          }),
          { status: 429 },
        ),
      )
      .mockResolvedValueOnce(new Response('{"accepted":', { status: 200 }));
    vi.stubGlobal('fetch', fetch);
    const delivery = createFeedEventTracker({
      send: sendBatch,
      now: Date.now,
      newSessionId: () => SNAPSHOT,
      subscribeAppState: () => () => undefined,
    });
    delivery.record({ ...originOf(1), event: 'follow', value: null });
    await delivery.flush('interval');
    await delivery.flush('interval');
    await delivery.flush('background');
    await delivery.flush('background');
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(fetch).toHaveBeenLastCalledWith(
      expect.stringContaining('/v1/feed/events'),
      expect.objectContaining({ keepalive: true }),
    );
  });

  it.each([
    { status: 503, code: 'rate_limited', attempts: 1 },
    { status: 429, code: 'internal', attempts: 2 },
    { status: 503, code: 'unavailable', attempts: 2 },
    { status: 503, code: 'internal', attempts: 1 },
  ])(
    'uses HTTP $status for retries even when the envelope says $code',
    async ({ status, code, attempts }) => {
      configureTestApiClient();
      const fetch = vi
        .fn()
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ error: { code, message: 'fixture', fields: {} } }), {
            status,
          }),
        )
        .mockResolvedValueOnce(new Response('{"accepted":1,"dropped":0}'));
      vi.stubGlobal('fetch', fetch);
      const delivery = createFeedEventTracker({
        send: sendBatch,
        now: Date.now,
        newSessionId: () => SNAPSHOT,
        subscribeAppState: () => () => undefined,
      });
      delivery.record({ ...originOf(1), event: 'follow', value: null });
      await delivery.flush('interval');
      await delivery.flush('background');
      expect(fetch).toHaveBeenCalledTimes(attempts);
    },
  );

  it('does not retry an accepted batch when the response stream breaks', async () => {
    configureTestApiClient();
    const response = new Response(null, { status: 200 });
    vi.spyOn(response, 'json').mockRejectedValue(new TypeError('Stream closed'));
    const fetch = vi.fn().mockResolvedValue(response);
    vi.stubGlobal('fetch', fetch);
    const delivery = createFeedEventTracker({
      send: sendBatch,
      now: Date.now,
      newSessionId: () => SNAPSHOT,
      subscribeAppState: () => () => undefined,
    });
    delivery.record({ ...originOf(1), event: 'follow', value: null });
    await delivery.flush('interval');
    await delivery.flush('background');
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('retry outcomes go back to the head of the queue', async () => {
    script.push(() => Promise.resolve('retry'));
    follow(0);
    follow(1);
    await vi.advanceTimersByTimeAsync(10_000);
    follow(2);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(sends).toHaveLength(2);
    expect(sends[1]?.body.events.map((event) => event.position)).toEqual([0, 1, 2]);

    script.push(() => Promise.resolve('drop'));
    follow(3);
    await vi.advanceTimersByTimeAsync(10_000);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(sends).toHaveLength(3);
  });

  it('a send that throws counts as a retry', async () => {
    script.push(() => Promise.reject(new Error('offline')));
    follow(0);
    await vi.advanceTimersByTimeAsync(10_000);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(sends.map((call) => call.body.events.map((event) => event.position))).toEqual([
      [0],
      [0],
    ]);
  });

  it('the queue keeps the newest 500', async () => {
    script.push(() => new Promise<SendOutcome>(() => undefined));
    for (let position = 0; position < 520; position += 1) {
      follow(position);
    }
    void tracker.flush('background');
    expect(sends).toHaveLength(1);
    const positions = sends[0]?.body.events.map((event) => event.position) ?? [];
    expect(positions[0]).toBe(20);
    expect(positions).toHaveLength(100);
    await Promise.resolve();
  });

  it('origin events reach the queue through the sink', async () => {
    reportFeedOriginEvent(originOf(4), 'follow');
    await tracker.flush('background');
    expect(sends[0]?.body.events).toEqual([
      { snapshotId: SNAPSHOT, position: 4, itemKey: OFFICE_KEY, event: 'follow' },
    ]);

    reportFeedOriginEvent(originOf(5), 'bookmark');
    tracker.stop();
    reportFeedOriginEvent(originOf(4), 'follow');
    await tracker.flush('background');
    expect(sends).toHaveLength(1);
  });

  it('a send that settles after stop changes nothing', async () => {
    const pending = deferred();
    script.push(() => pending.promise);
    follow(0);
    void tracker.flush('background');
    expect(sends).toHaveLength(1);
    tracker.stop();
    pending.resolve('retry');
    await vi.advanceTimersByTimeAsync(0);
    await tracker.flush('background');
    expect(sends).toHaveLength(1);
  });

  it('one request at a time', async () => {
    const pending = deferred();
    script.push(() => pending.promise);
    follow(0);
    void tracker.flush('background');
    follow(1);
    await tracker.flush('background');
    await tracker.flush('interval');
    expect(sends).toHaveLength(1);

    pending.resolve('ok');
    await vi.advanceTimersByTimeAsync(0);
    await tracker.flush('background');
    expect(sends).toHaveLength(2);
    expect(sends[1]?.body.events.map((event) => event.position)).toEqual([1]);
  });

  it('stop sends nothing and renews the session', async () => {
    follow(0);
    const session = tracker.currentSessionId();
    tracker.stop();
    expect(tracker.currentSessionId()).not.toBe(session);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(sends).toHaveLength(0);
  });
});
