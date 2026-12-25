import { getListMessagesQueryKey } from '@citizenrun/shared/api';
import { QueryClient, QueryObserver } from '@tanstack/react-query';
import type { QueryKey } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { liveThread } from './live-thread';
import { createPoller } from './polling';
import type { Poller } from './polling';
import { liveKeys } from './query-keys';
import { systemTimers } from './timers';

type Probe = { calls: () => number; reset: () => void; unsubscribe: () => void };

let client: QueryClient;
let poller: Poller;
const probes: Probe[] = [];

async function active(queryKey: QueryKey): Promise<Probe> {
  let calls = 0;
  const observer = new QueryObserver(client, {
    queryKey,
    queryFn: () => {
      calls += 1;
      return { ok: true };
    },
  });
  const unsubscribe = observer.subscribe(() => undefined);
  await vi.advanceTimersByTimeAsync(0);
  calls = 0;
  const probe = {
    calls: () => calls,
    reset: () => {
      calls = 0;
    },
    unsubscribe,
  };
  probes.push(probe);
  return probe;
}

async function mountAll(): Promise<{ counts: Probe; conversation: Probe; messages: Probe }> {
  return {
    counts: await active(liveKeys.unreadCounts()),
    conversation: await active(liveKeys.conversation('c1')),
    messages: await active(getListMessagesQueryKey('c1')),
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  poller = createPoller({ queryClient: client, liveThread, timers: systemTimers });
});

afterEach(() => {
  poller.stop();
  for (const probe of probes.splice(0)) probe.unsubscribe();
  client.clear();
  liveThread.set(null);
  vi.useRealTimers();
});

describe('createPoller', () => {
  it('refetches the counts every 30 seconds and the open thread every 5 seconds', async () => {
    const q = await mountAll();
    liveThread.set('c1');
    poller.start();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(q.counts.calls()).toBe(1);
    expect(q.conversation.calls()).toBe(6);
    expect(q.messages.calls()).toBe(6);
  });

  it('the first refetch comes one interval after start', async () => {
    const q = await mountAll();
    liveThread.set('c1');
    poller.start();
    await vi.advanceTimersByTimeAsync(4_999);
    expect(q.conversation.calls()).toBe(0);
    expect(q.messages.calls()).toBe(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(q.conversation.calls()).toBe(1);
    await vi.advanceTimersByTimeAsync(24_999);
    expect(q.counts.calls()).toBe(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(q.counts.calls()).toBe(1);
  });

  it('no thread refetch while no thread is open', async () => {
    const q = await mountAll();
    poller.start();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(q.conversation.calls()).toBe(0);
    expect(q.messages.calls()).toBe(0);
    expect(q.counts.calls()).toBe(1);
  });

  it('each tick polls the thread open at that moment', async () => {
    const q = await mountAll();
    const c2 = await active(liveKeys.conversation('c2'));
    liveThread.set('c1');
    poller.start();
    await vi.advanceTimersByTimeAsync(5_000);
    liveThread.set('c2');
    await vi.advanceTimersByTimeAsync(5_000);
    liveThread.set(null);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(q.conversation.calls()).toBe(1);
    expect(c2.calls()).toBe(1);
  });

  it('a read slower than an interval is left to finish', async () => {
    let asked = 0;
    const observer = new QueryObserver(client, {
      queryKey: liveKeys.conversation('c1'),
      queryFn: () => {
        asked += 1;
        const read = asked;
        return new Promise<number>((resolve) => setTimeout(resolve, read === 1 ? 0 : 7_000, read));
      },
    });
    probes.push({
      calls: () => asked,
      reset: () => undefined,
      unsubscribe: observer.subscribe(() => undefined),
    });
    await vi.advanceTimersByTimeAsync(0);
    liveThread.set('c1');
    poller.start();
    await vi.advanceTimersByTimeAsync(12_000);
    expect(client.getQueryData(liveKeys.conversation('c1'))).toBe(2);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(client.getQueryData(liveKeys.conversation('c1'))).toBe(3);
  });

  it('start twice keeps one set of timers and does not reset them', async () => {
    const q = await mountAll();
    liveThread.set('c1');
    poller.start();
    await vi.advanceTimersByTimeAsync(3_000);
    poller.start();
    expect(poller.isRunning()).toBe(true);
    await vi.advanceTimersByTimeAsync(1_999);
    expect(q.conversation.calls()).toBe(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(q.conversation.calls()).toBe(1);
    await vi.advanceTimersByTimeAsync(3_000);
    expect(q.conversation.calls()).toBe(1);
  });

  it('stop ends both timers', async () => {
    const q = await mountAll();
    liveThread.set('c1');
    poller.start();
    await vi.advanceTimersByTimeAsync(5_000);
    poller.stop();
    poller.stop();
    expect(poller.isRunning()).toBe(false);
    q.conversation.reset();
    await vi.advanceTimersByTimeAsync(600_000);
    expect(q.conversation.calls()).toBe(0);
    expect(q.messages.calls()).toBe(1);
    expect(q.counts.calls()).toBe(0);
  });

  it('only active queries are refetched', async () => {
    let calls = 0;
    await client.query({
      queryKey: liveKeys.conversation('c1'),
      queryFn: () => {
        calls += 1;
        return { ok: true };
      },
    });
    liveThread.set('c1');
    poller.start();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(calls).toBe(1);
  });
});
