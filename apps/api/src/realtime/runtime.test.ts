import type { Db } from '@citizenrun/db';
import { createLogger } from '@citizenrun/shared';
import type { OsEvent } from '@citizenrun/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Hub } from './hub.ts';
import type { ListenerOptions } from './listener.ts';

// The wiring of the listener and the hub, with both modules replaced: what each listener callback
// reaches, and the order of the shutdown.

const calls: string[] = [];
let listenerOptions: ListenerOptions | null = null;
let shutdownGate: Promise<void> = Promise.resolve();

const hub = {
  add: vi.fn(),
  handle: vi.fn((event: OsEvent) => {
    calls.push(`hub.handle ${event.t}`);
  }),
  listenerUp: vi.fn((afterReconnect: boolean) => {
    calls.push(`hub.listenerUp ${String(afterReconnect)}`);
  }),
  listenerDown: vi.fn(() => {
    calls.push('hub.listenerDown');
  }),
  isAccepting: vi.fn(() => true),
  shutdown: vi.fn(async () => {
    calls.push('hub.shutdown start');
    await shutdownGate;
    calls.push('hub.shutdown end');
  }),
  runSessionRecheck: vi.fn(() => Promise.resolve()),
} satisfies Hub;

const listener = {
  start: vi.fn(() => {
    calls.push('listener.start');
    return Promise.resolve();
  }),
  stop: vi.fn(() => {
    calls.push('listener.stop');
    return Promise.resolve();
  }),
  backendPid: vi.fn(() => null),
};

vi.mock('./hub.ts', () => ({
  createHub: vi.fn(() => hub),
}));

vi.mock('./listener.ts', () => ({
  createListener: vi.fn((options: ListenerOptions) => {
    listenerOptions = options;
    return listener;
  }),
}));

const { startRealtime } = await import('./runtime.ts');

// No query reaches this object: the hub is replaced.
const NO_DB = new Proxy(
  {},
  {
    get() {
      throw new Error('the database was read');
    },
  },
) as Db; // a stand-in no member of which is ever read

function options(hooks?: Parameters<typeof startRealtime>[0]['hooks']) {
  return {
    db: NO_DB,
    databaseUrl: 'postgres://fixture@127.0.0.1:9/never',
    logger: createLogger({ service: 'api', level: 'error', sink: () => undefined }),
    now: () => new Date(0),
    random: () => 0,
    flags: { isOn: () => Promise.resolve(false) },
    ...(hooks === undefined ? {} : { hooks }),
  };
}

function listenerOpts(): ListenerOptions {
  if (listenerOptions === null) {
    throw new Error('createListener was not called');
  }
  return listenerOptions;
}

beforeEach(() => {
  calls.length = 0;
  listenerOptions = null;
  shutdownGate = Promise.resolve();
  vi.clearAllMocks();
});

describe('startRealtime', () => {
  it('an event from the listener reaches hub.handle', async () => {
    const realtime = await startRealtime(options());
    expect(realtime.hub).toBe(hub);
    expect(calls).toEqual(['listener.start']);
    const event: OsEvent = { u: '0190a0f0-0000-7000-8000-000000000001', t: 'unread' };
    listenerOpts().onEvent(event);
    expect(hub.handle).toHaveBeenCalledWith(event);
    expect(listenerOpts().databaseUrl).toBe('postgres://fixture@127.0.0.1:9/never');
  });

  it('onUp(true) calls listenerUp(true) and the hook', async () => {
    const onListenerUp = vi.fn((afterReconnect: boolean) => {
      calls.push(`hook.up ${String(afterReconnect)}`);
    });
    await startRealtime(options({ onListenerUp }));
    calls.length = 0;
    listenerOpts().onUp(true);
    expect(calls).toEqual(['hub.listenerUp true', 'hook.up true']);
    listenerOpts().onUp(false);
    expect(hub.listenerUp).toHaveBeenLastCalledWith(false);
    expect(onListenerUp).toHaveBeenLastCalledWith(false);
  });

  it('onDown calls listenerDown and the hook', async () => {
    const onListenerDown = vi.fn(() => {
      calls.push('hook.down');
    });
    await startRealtime(options({ onListenerDown }));
    calls.length = 0;
    listenerOpts().onDown();
    expect(calls).toEqual(['hub.listenerDown', 'hook.down']);
  });

  it('stop shuts the hub down before stopping the listener, once', async () => {
    let open: () => void = () => undefined;
    shutdownGate = new Promise<void>((resolve) => {
      open = resolve;
    });
    const realtime = await startRealtime(options());
    calls.length = 0;
    const first = realtime.stop();
    const second = realtime.stop();
    expect(second).toBe(first);
    await Promise.resolve();
    expect(calls).toEqual(['hub.shutdown start']);
    open();
    await first;
    expect(calls).toEqual(['hub.shutdown start', 'hub.shutdown end', 'listener.stop']);
    expect(hub.shutdown).toHaveBeenCalledTimes(1);
    expect(listener.stop).toHaveBeenCalledTimes(1);
    await realtime.stop();
    expect(hub.shutdown).toHaveBeenCalledTimes(1);
  });
});
