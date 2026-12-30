import { CLIENT_CONNECT_TIMEOUT_MS } from '@citizenrun/shared';
import type { WsServerFrame } from '@citizenrun/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { FakeWebSocket } from '@/test/platform/fake-web-socket';

import { createRealtimeConnection } from './connection';
import type { RealtimeConnection } from './connection';
import { systemTimers } from './timers';
import type { Timers } from './timers';

const TEN_MINUTES = 600_000;
const C1 = '01890000-0000-7000-8000-0000000000c1';
const M1 = '01890000-0000-7000-8000-0000000000a1';

type RecordingPoller = {
  running: boolean;
  starts: number;
  stops: number;
  start(): void;
  stop(): void;
};

type Harness = {
  connection: RealtimeConnection;
  sockets: FakeWebSocket[];
  headers: string[];
  poller: RecordingPoller;
  dispatched: WsServerFrame[];
  others: unknown[];
  closed: number[];
  /** For each opening, whether many others may open at the same moment. */
  crowds: boolean[];
  counts: { opens: number; sessionEnded: number; clientHeader: number };
  setRandom(value: number): void;
  setOpenThrows(value: boolean): void;
  latest(): FakeWebSocket;
};

function harness(
  options: { random?: number; answerPings?: boolean; timers?: Timers } = {},
): Harness {
  let random = options.random ?? 0;
  let openThrows = false;
  const answerPings = options.answerPings ?? true;
  const sockets: FakeWebSocket[] = [];
  const headers: string[] = [];
  const dispatched: WsServerFrame[] = [];
  const others: unknown[] = [];
  const closed: number[] = [];
  const crowds: boolean[] = [];
  const counts = { opens: 0, sessionEnded: 0, clientHeader: 0 };
  const poller: RecordingPoller = {
    running: false,
    starts: 0,
    stops: 0,
    start() {
      this.starts += 1;
      this.running = true;
    },
    stop() {
      this.stops += 1;
      this.running = false;
    },
  };
  const connection = createRealtimeConnection({
    openSocket: (header) => {
      headers.push(header);
      if (openThrows) throw new Error('socket refused');
      const socket = new FakeWebSocket('ws://api.test/v1/ws');
      if (answerPings) {
        const send = socket.send.bind(socket);
        socket.send = (data: string) => {
          send(data);
          const frame = JSON.parse(data) as { type: string; id: number };
          // The server answers after the frame has left, never inside send().
          queueMicrotask(() => {
            if (socket.readyState === FakeWebSocket.OPEN) {
              socket.serverSend({ type: 'pong', id: frame.id });
            }
          });
        };
      }
      sockets.push(socket);
      return socket;
    },
    clientHeader: () => {
      counts.clientHeader += 1;
      return 'ios/1.0.0';
    },
    dispatch: (frame) => {
      dispatched.push(frame);
    },
    onOther: (raw) => {
      others.push(raw);
    },
    onClosed: (code) => {
      closed.push(code);
    },
    onOpen: (isCrowd) => {
      crowds.push(isCrowd);
      counts.opens += 1;
    },
    onSessionEnded: () => {
      counts.sessionEnded += 1;
    },
    random: () => random,
    timers: options.timers ?? systemTimers,
    poller,
  });
  return {
    connection,
    sockets,
    headers,
    poller,
    dispatched,
    others,
    closed,
    crowds,
    counts,
    setRandom: (value) => {
      random = value;
    },
    setOpenThrows: (value) => {
      openThrows = value;
    },
    latest: () => {
      const socket = sockets.at(-1);
      if (socket === undefined) throw new Error('no socket yet');
      return socket;
    },
  };
}

async function advance(ms: number): Promise<void> {
  await vi.advanceTimersByTimeAsync(ms);
}

/** Asserts the next socket comes exactly `ms` after now. */
async function expectNextSocketAfter(h: Harness, ms: number): Promise<void> {
  const before = h.sockets.length;
  await advance(ms - 1);
  expect(h.sockets.length).toBe(before);
  await advance(1);
  expect(h.sockets.length).toBe(before + 1);
}

async function startOpen(h: Harness): Promise<FakeWebSocket> {
  h.connection.start();
  const socket = h.latest();
  socket.serverOpen();
  await advance(0);
  return socket;
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('createRealtimeConnection', () => {
  it('start connects at once when focused and online, with the client header', () => {
    const h = harness();
    h.connection.start();
    expect(h.connection.state()).toBe('connecting');
    expect(h.sockets).toHaveLength(1);
    expect(h.headers).toEqual(['ios/1.0.0']);
    expect(h.counts.clientHeader).toBe(1);
  });

  it('start waits while unfocused and connects when focus returns', async () => {
    const h = harness();
    h.connection.focusChanged(false);
    h.connection.start();
    expect(h.connection.state()).toBe('waiting');
    await advance(TEN_MINUTES);
    expect(h.sockets).toHaveLength(0);
    h.connection.focusChanged(true);
    expect(h.sockets).toHaveLength(1);
    expect(h.connection.state()).toBe('connecting');
  });

  it('start waits while offline and connects when back online', async () => {
    const h = harness();
    h.connection.onlineChanged(false);
    h.connection.start();
    expect(h.connection.state()).toBe('waiting');
    await advance(TEN_MINUTES);
    expect(h.sockets).toHaveLength(0);
    h.connection.onlineChanged(true);
    expect(h.sockets).toHaveLength(1);
    expect(h.connection.state()).toBe('connecting');
  });

  it('open sets open, resets the attempt, stops polling and calls onOpen', async () => {
    const h = harness();
    h.connection.start();
    h.latest().failOpen();
    await expectNextSocketAfter(h, 500);
    h.latest().failOpen();
    await expectNextSocketAfter(h, 1_000);
    expect(h.poller.running).toBe(true);
    h.latest().serverOpen();
    expect(h.connection.state()).toBe('open');
    expect(h.poller.running).toBe(false);
    expect(h.counts.opens).toBe(1);
    // The attempt is back at 0: the next backoff is the first one.
    h.latest().serverClose(1006);
    await expectNextSocketAfter(h, 500);
  });

  it('a socket not open within 10 seconds is closed and retried with backoff', async () => {
    const h = harness();
    h.connection.start();
    const first = h.latest();
    await advance(9_999);
    expect(first.closeCalled).toBe(false);
    await advance(1);
    expect(first.closeCalled).toBe(true);
    expect(first.closedWith).toBe(1000);
    expect(h.connection.state()).toBe('waiting');
    await expectNextSocketAfter(h, 500);
    expect(h.connection.state()).toBe('connecting');
  });

  it('openSocket throwing is a failure before open', async () => {
    const h = harness();
    h.setOpenThrows(true);
    h.connection.start();
    expect(h.headers).toHaveLength(1);
    expect(h.sockets).toHaveLength(0);
    expect(h.connection.state()).toBe('waiting');
    expect(h.poller.running).toBe(true);
    h.setOpenThrows(false);
    await expectNextSocketAfter(h, 500);
  });

  it('an error before open is one failure', async () => {
    const h = harness();
    h.connection.start();
    h.latest().failOpen();
    expect(h.connection.state()).toBe('waiting');
    await advance(500);
    expect(h.sockets).toHaveLength(2);
    // A second failure counted for the same socket would have opened another one by now.
    await advance(5_000);
    expect(h.sockets).toHaveLength(2);
  });

  it('frames that parse go to dispatch and others are dropped', async () => {
    const h = harness();
    const socket = await startOpen(h);
    socket.serverSend({ type: 'message', conversationId: C1, messageId: M1 });
    socket.serverSend('not json');
    socket.serverSend({ type: 'typing' });
    socket.serverSend({ type: 'unread', messages: 'three', requests: 0 });
    socket.onmessage?.call(socket, new MessageEvent('message', { data: new ArrayBuffer(4) }));
    expect(h.dispatched).toEqual([{ type: 'message', conversationId: C1, messageId: M1 }]);
    expect(h.connection.state()).toBe('open');
  });

  it('hands on what it does not know, and nothing that is no JSON', async () => {
    const h = harness();
    const socket = await startOpen(h);
    socket.serverSend({ type: 'rooms_reset' });
    socket.serverSend({ type: 'unread', messages: -1, requests: 0 });
    socket.onmessage?.({ data: 'not json' } as MessageEvent);
    expect(h.dispatched).toEqual([]);
    expect(h.others).toEqual([
      { type: 'rooms_reset' },
      { type: 'unread', messages: -1, requests: 0 },
    ]);
    h.connection.stop();
  });

  it('sends for the chats on the open socket alone, and says with which code it was closed', async () => {
    const h = harness({ answerPings: false });
    expect(h.connection.send('before')).toBe(false);
    h.connection.start();
    expect(h.connection.send('while connecting')).toBe(false);
    h.latest().serverOpen();
    await advance(0);
    expect(h.connection.send('{"type":"watch"}')).toBe(true);
    expect(h.latest().sent).toEqual(['{"type":"watch"}']);
    h.latest().serverClose(4400);
    expect(h.closed).toEqual([4400]);
    expect(h.connection.send('after')).toBe(false);
    // One it closes itself says nothing.
    h.connection.stop();
    expect(h.closed).toEqual([4400]);
  });

  it('pings every 25 seconds with an incrementing id', async () => {
    const h = harness();
    const socket = await startOpen(h);
    await advance(24_999);
    expect(socket.sent).toEqual([]);
    await advance(1);
    expect(socket.sent).toEqual(['{"type":"ping","id":0}']);
    await advance(25_000);
    expect(socket.sent).toEqual(['{"type":"ping","id":0}', '{"type":"ping","id":1}']);
    expect(h.connection.state()).toBe('open');
    // Pongs are consumed, never dispatched.
    expect(h.dispatched).toEqual([]);
  });

  it('a matching pong clears the timeout', async () => {
    const h = harness({ answerPings: false });
    const socket = await startOpen(h);
    await advance(26_000);
    socket.serverSend({ type: 'pong', id: 0 });
    await advance(10_000);
    expect(h.connection.state()).toBe('open');
    expect(socket.closeCalled).toBe(false);
  });

  it('a pong with another id does not', async () => {
    const h = harness({ answerPings: false });
    const socket = await startOpen(h);
    await advance(26_000);
    socket.serverSend({ type: 'pong', id: 7 });
    await advance(8_999);
    expect(socket.closeCalled).toBe(false);
    await advance(1);
    expect(socket.closedWith).toBe(4000);
    expect(h.connection.state()).toBe('waiting');
  });

  it('4401 goes idle, calls onSessionEnded and never reconnects by itself', async () => {
    const h = harness();
    const socket = await startOpen(h);
    socket.serverClose(4401);
    expect(h.connection.state()).toBe('idle');
    expect(h.counts.sessionEnded).toBe(1);
    expect(h.poller.running).toBe(false);
    h.connection.focusChanged(false);
    h.connection.focusChanged(true);
    await advance(TEN_MINUTES);
    expect(h.sockets).toHaveLength(1);
    expect(h.poller.running).toBe(false);
    h.connection.start();
    expect(h.sockets).toHaveLength(2);
    expect(h.connection.state()).toBe('connecting');
  });

  it('4409 parks until focus is gained', async () => {
    const h = harness();
    const socket = await startOpen(h);
    socket.serverClose(4409);
    expect(h.connection.state()).toBe('parked');
    await advance(TEN_MINUTES);
    expect(h.sockets).toHaveLength(1);
    expect(h.poller.running).toBe(true);
    h.connection.focusChanged(false);
    expect(h.poller.running).toBe(false);
    h.connection.focusChanged(true);
    expect(h.sockets).toHaveLength(2);
    expect(h.connection.state()).toBe('connecting');
    h.latest().failOpen();
    await expectNextSocketAfter(h, 500);
  });

  it('4429 waits 60 seconds', async () => {
    const h = harness();
    const socket = await startOpen(h);
    socket.serverClose(4429);
    expect(h.connection.state()).toBe('waiting');
    await expectNextSocketAfter(h, 60_000);
  });

  it('1001 reconnects within the deploy spread and resets the attempt', async () => {
    const h = harness({ random: 0.5 });
    h.connection.start();
    h.latest().failOpen();
    await expectNextSocketAfter(h, 750);
    h.latest().failOpen();
    await expectNextSocketAfter(h, 1_500);
    // Two failed attempts; a deploy's close before open still resets them.
    h.latest().serverClose(1001);
    expect(h.connection.state()).toBe('waiting');
    await expectNextSocketAfter(h, 2_500);
    h.setRandom(0);
    h.latest().failOpen();
    await expectNextSocketAfter(h, 500);
  });

  it('every other close code backs off with jitter', async () => {
    for (const code of [1000, 1006, 1009, 1011, 1013, 4000, 4400]) {
      const h = harness();
      h.connection.start();
      h.latest().failOpen();
      await advance(500);
      const socket = h.latest();
      socket.serverOpen();
      socket.serverClose(code);
      expect(h.connection.state()).toBe('waiting');
      // The attempt was reset at open: the first backoff delay.
      await expectNextSocketAfter(h, 500);
      h.connection.stop();
    }
  });

  it('spreads the first try after a socket was lost over seconds, and no later one', async () => {
    for (const lose of [
      (h: Harness): Promise<void> => {
        h.latest().serverClose(1006);
        return Promise.resolve();
      },
      // No answer to a ping.
      () => advance(35_000),
    ]) {
      const h = harness({ random: 0.5, answerPings: false });
      await startOpen(h);
      const before = h.sockets.length;
      await lose(h);
      expect(h.connection.state()).toBe('waiting');
      await expectNextSocketAfter(h, 3_000);
      expect(h.sockets).toHaveLength(before + 1);
      // It was refused: the pauses grow from here as ever.
      h.latest().failOpen();
      await expectNextSocketAfter(h, 1_500);
      h.connection.stop();
    }
  });

  it('says of an opening whether the server had every app open one', async () => {
    const h = harness();
    const socket = await startOpen(h);
    expect(h.crowds).toEqual([false]);
    socket.serverClose(1001);
    await advance(0);
    h.latest().serverOpen();
    expect(h.crowds).toEqual([false, true]);
    // The person came back to the app by themselves.
    h.connection.focusChanged(false);
    await advance(60_000);
    h.connection.focusChanged(true);
    h.latest().serverOpen();
    expect(h.crowds).toEqual([false, true, false]);
    // So does one whose network was gone, and one who signs in.
    h.latest().serverClose(1006);
    h.connection.onlineChanged(false);
    h.connection.onlineChanged(true);
    h.latest().serverOpen();
    h.connection.stop();
    h.connection.start();
    h.latest().serverOpen();
    expect(h.crowds).toEqual([false, true, false, false, false]);
    h.connection.stop();
  });

  it('backoff grows and is capped', async () => {
    const h = harness();
    h.connection.start();
    for (const delay of [500, 1_000, 2_000, 4_000, 8_000, 15_000, 15_000]) {
      h.latest().failOpen();
      await expectNextSocketAfter(h, delay);
    }
    h.connection.stop();

    const delays: number[] = [];
    const recording: Timers = {
      ...systemTimers,
      setTimeout: (fn, ms) => {
        if (ms !== CLIENT_CONNECT_TIMEOUT_MS) delays.push(ms);
        return systemTimers.setTimeout(fn, ms);
      },
    };
    const high = harness({ random: 0.999, timers: recording });
    high.connection.start();
    for (let i = 0; i < 7; i += 1) {
      high.latest().failOpen();
      // To the next socket exactly, before its own connect timeout can fail it.
      await advance(Math.ceil(delays.at(-1) ?? 0));
      expect(high.sockets).toHaveLength(i + 2);
    }
    const ranges = [
      [500, 1_000],
      [1_000, 2_000],
      [2_000, 4_000],
      [4_000, 8_000],
      [8_000, 16_000],
      [15_000, 30_000],
      [15_000, 30_000],
    ] as const;
    expect(delays).toHaveLength(ranges.length);
    ranges.forEach(([low, top], i) => {
      expect(delays[i]).toBeGreaterThanOrEqual(low);
      expect(delays[i]).toBeLessThan(top);
    });
  });

  it('polling runs while not open and focused', async () => {
    const h = harness();
    h.connection.start();
    h.latest().failOpen();
    expect(h.poller.running).toBe(true);
    const stops = h.poller.stops;
    // A reconnect attempt while waiting never stops it.
    await advance(500);
    expect(h.connection.state()).toBe('connecting');
    expect(h.poller.running).toBe(true);
    expect(h.poller.stops).toBe(stops);
    h.latest().serverOpen();
    expect(h.poller.running).toBe(false);
    h.latest().serverClose(1006);
    expect(h.poller.running).toBe(true);
    h.connection.focusChanged(false);
    expect(h.poller.running).toBe(false);
    h.connection.focusChanged(true);
    expect(h.poller.running).toBe(true);
    expect(h.connection.state()).toBe('connecting');
  });

  it('losing focus for 60 seconds closes with 1000 and parks', async () => {
    const h = harness();
    const socket = await startOpen(h);
    h.connection.focusChanged(false);
    await advance(59_999);
    expect(h.connection.state()).toBe('open');
    expect(socket.closeCalled).toBe(false);
    await advance(1);
    expect(socket.closedWith).toBe(1000);
    expect(h.connection.state()).toBe('parked');
    expect(h.poller.running).toBe(false);
    await advance(TEN_MINUTES);
    expect(h.sockets).toHaveLength(1);
  });

  it('focus back within 60 seconds keeps the socket', async () => {
    const h = harness();
    const socket = await startOpen(h);
    h.connection.focusChanged(false);
    await advance(30_000);
    h.connection.focusChanged(true);
    await advance(60_000);
    expect(h.connection.state()).toBe('open');
    expect(socket.closeCalled).toBe(false);
    expect(h.sockets).toHaveLength(1);
  });

  it('focus gained while waiting connects now and cancels the pending reconnect', async () => {
    const h = harness();
    h.connection.start();
    h.latest().failOpen();
    await advance(500);
    h.latest().failOpen();
    expect(h.sockets).toHaveLength(2);
    h.connection.focusChanged(false);
    h.connection.focusChanged(true);
    expect(h.sockets).toHaveLength(3);
    // The reconnect that was due at 1,000 ms opens nothing more.
    await advance(5_000);
    expect(h.sockets).toHaveLength(3);
  });

  it('offline cancels the pending reconnect and online connects now', async () => {
    const h = harness();
    h.connection.start();
    h.latest().failOpen();
    h.connection.onlineChanged(false);
    await advance(TEN_MINUTES);
    expect(h.sockets).toHaveLength(1);
    expect(h.connection.state()).toBe('waiting');
    h.connection.onlineChanged(true);
    expect(h.sockets).toHaveLength(2);
    expect(h.connection.state()).toBe('connecting');
  });

  it('stop closes with 1000, goes idle, clears every timer and stops polling', async () => {
    const h = harness();
    const socket = await startOpen(h);
    h.connection.focusChanged(false);
    h.connection.stop();
    expect(socket.closedWith).toBe(1000);
    expect(h.connection.state()).toBe('idle');
    expect(h.poller.running).toBe(false);
    await advance(TEN_MINUTES);
    expect(socket.sent).toEqual([]);
    expect(h.sockets).toHaveLength(1);
    expect(h.connection.state()).toBe('idle');
  });

  it("a dropped socket's late close event changes nothing", async () => {
    const h = harness();
    await startOpen(h);
    h.connection.stop();
    const before = { ...h.counts, dispatched: h.dispatched.length, stops: h.poller.stops };
    await advance(0);
    expect(h.connection.state()).toBe('idle');
    expect({ ...h.counts, dispatched: h.dispatched.length, stops: h.poller.stops }).toEqual(before);
    await advance(TEN_MINUTES);
    expect(h.sockets).toHaveLength(1);
  });
});
