import { EventEmitter } from 'node:events';
import { createLogger } from '@citizenrun/shared';
import type { OsEvent } from '@citizenrun/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createListener } from './listener.ts';
import type { Listener } from './listener.ts';

// L-realtime-listener against a scripted pg client: no database, fake timers.

type Mode = 'ok' | 'fail' | 'hang';

type Behaviour = { connect: Mode; listen: Mode; pid: Mode; heartbeat: Mode; nextPid: number };

const DEFAULT_PID = 4242;
const behaviour: Behaviour = {
  connect: 'ok',
  listen: 'ok',
  pid: 'ok',
  heartbeat: 'ok',
  nextPid: DEFAULT_PID,
};
const clients: FakeClient[] = [];

class FakeClientError extends Error {
  override readonly name = 'FakeClientError';
}

function scripted<T>(mode: Mode, value: T): Promise<T> {
  if (mode === 'fail') {
    return Promise.reject(new FakeClientError('scripted failure'));
  }
  if (mode === 'hang') {
    return new Promise<T>(() => undefined);
  }
  return Promise.resolve(value);
}

class FakeClient extends EventEmitter {
  readonly options: unknown;
  readonly queries: string[] = [];
  ended = false;

  constructor(options: unknown) {
    super();
    this.options = options;
    clients.push(this);
  }

  connect(): Promise<void> {
    return scripted(behaviour.connect, undefined);
  }

  query(text: string): Promise<{ rows: unknown[] }> {
    this.queries.push(text);
    if (text.startsWith('LISTEN')) {
      return scripted(behaviour.listen, { rows: [] });
    }
    if (text.startsWith('select pg_backend_pid()')) {
      return scripted(behaviour.pid, { rows: [{ pid: behaviour.nextPid }] });
    }
    if (text === 'SELECT 1') {
      return scripted(behaviour.heartbeat, { rows: [{ '?column?': 1 }] });
    }
    return Promise.resolve({ rows: [] });
  }

  escapeIdentifier(value: string): string {
    return `"${value.replaceAll('"', '""')}"`;
  }

  end(): Promise<void> {
    this.ended = true;
    this.emit('end');
    return Promise.resolve();
  }
}

vi.mock('pg', () => ({
  default: {
    get Client() {
      return FakeClient;
    },
  },
}));

const CONNECTION_STRING = 'postgres://listener:SECRETMARK@db.invalid:5432/app';
const USER = '0195a7e0-1c2d-7f00-8a11-2b3c4d5e6f70';
const CONVERSATION = '0195a7e0-1c2d-7f00-8a11-2b3c4d5e6f71';
const MESSAGE = '0195a7e1-1c2d-7f00-8a11-2b3c4d5e6f72';
const MESSAGE_EVENT = { u: USER, t: 'message', c: CONVERSATION, m: MESSAGE } as const;

type Harness = {
  listener: Listener;
  events: OsEvent[];
  onUp: ReturnType<typeof vi.fn<(afterReconnect: boolean) => void>>;
  onDown: ReturnType<typeof vi.fn<() => void>>;
  lines: string[];
};

function makeListener(
  options: { random?: () => number; onEvent?: (event: OsEvent) => void } = {},
): Harness {
  const events: OsEvent[] = [];
  const lines: string[] = [];
  const onUp = vi.fn<(afterReconnect: boolean) => void>();
  const onDown = vi.fn<() => void>();
  const logger = createLogger({
    service: 'api',
    level: 'debug',
    sink: (line) => {
      lines.push(line);
    },
  });
  const listener = createListener({
    databaseUrl: CONNECTION_STRING,
    onEvent:
      options.onEvent ??
      ((event) => {
        events.push(event);
      }),
    onUp,
    onDown,
    logger,
    random: options.random ?? (() => 0),
  });
  return { listener, events, onUp, onDown, lines };
}

function client(index: number): FakeClient {
  const found = clients[index];
  if (found === undefined) {
    throw new Error(`No client ${String(index)}.`);
  }
  return found;
}

function lastClient(): FakeClient {
  return client(clients.length - 1);
}

function notify(target: FakeClient, channel: string, payload: string): void {
  target.emit('notification', { processId: 1, channel, payload });
}

function linesWith(lines: readonly string[], event: string): Record<string, unknown>[] {
  return lines
    .map((line): Record<string, unknown> => {
      const parsed: unknown = JSON.parse(line);
      return parsed !== null && typeof parsed === 'object' ? { ...parsed } : {};
    })
    .filter((line) => line.event === event);
}

beforeEach(() => {
  vi.useFakeTimers();
  clients.length = 0;
  behaviour.connect = 'ok';
  behaviour.listen = 'ok';
  behaviour.pid = 'ok';
  behaviour.heartbeat = 'ok';
  behaviour.nextPid = DEFAULT_PID;
});

afterEach(() => {
  vi.useRealTimers();
});

describe('createListener', () => {
  it('starts one client named citizenrun-api-listen with keep-alive and listens on os_events', async () => {
    const h = makeListener();
    await h.listener.start();
    expect(clients).toHaveLength(1);
    expect(client(0).options).toEqual({
      connectionString: CONNECTION_STRING,
      keepAlive: true,
      keepAliveInitialDelayMillis: 10000,
      application_name: 'citizenrun-api-listen',
    });
    expect(client(0).queries).toEqual([
      'LISTEN "os_events"',
      'select pg_backend_pid()::int as pid',
    ]);
    expect(h.onUp.mock.calls).toEqual([[false]]);
    expect(h.onDown).not.toHaveBeenCalled();
    expect(h.listener.backendPid()).toBe(4242);
  });

  it('passes a valid event to onEvent', async () => {
    const h = makeListener();
    await h.listener.start();
    notify(client(0), 'os_events', JSON.stringify(MESSAGE_EVENT));
    expect(h.events).toEqual([MESSAGE_EVENT]);
  });

  it('ignores another channel', async () => {
    const h = makeListener();
    await h.listener.start();
    notify(client(0), 'other', JSON.stringify(MESSAGE_EVENT));
    expect(h.events).toEqual([]);
    expect(linesWith(h.lines, 'realtime.bad_event')).toHaveLength(0);
  });

  it('drops a payload that does not parse and logs no part of it', async () => {
    const h = makeListener();
    await h.listener.start();
    notify(client(0), 'os_events', '{"u":"PRIVMARK');
    notify(client(0), 'os_events', JSON.stringify({ u: USER, t: 'typing' }));
    expect(h.events).toEqual([]);
    const bad = linesWith(h.lines, 'realtime.bad_event');
    expect(bad).toHaveLength(2);
    expect(bad.every((line) => line.level === 'warn')).toBe(true);
    for (const line of h.lines) {
      expect(line).not.toContain('PRIVMARK');
      expect(line).not.toContain('typing');
    }
  });

  it('an onEvent that throws is logged and the listener keeps running', async () => {
    let calls = 0;
    const received: OsEvent[] = [];
    const h = makeListener({
      onEvent: (event) => {
        calls += 1;
        if (calls === 1) {
          throw new TypeError('dispatch broke');
        }
        received.push(event);
      },
    });
    await h.listener.start();
    notify(client(0), 'os_events', JSON.stringify(MESSAGE_EVENT));
    notify(client(0), 'os_events', JSON.stringify({ u: USER, t: 'unread' }));
    expect(received).toEqual([{ u: USER, t: 'unread' }]);
    const failed = linesWith(h.lines, 'realtime.dispatch_failed');
    expect(failed).toHaveLength(1);
    expect(failed[0]?.level).toBe('error');
    expect(failed[0]?.errorClass).toBe('TypeError');
    expect(h.lines.join('\n')).not.toContain('dispatch broke');
    expect(h.onDown).not.toHaveBeenCalled();
  });

  it('heartbeat runs SELECT 1 every 15 seconds', async () => {
    const h = makeListener();
    await h.listener.start();
    await vi.advanceTimersByTimeAsync(14_999);
    expect(client(0).queries.filter((q) => q === 'SELECT 1')).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(45_000 - 14_999);
    expect(client(0).queries.filter((q) => q === 'SELECT 1')).toHaveLength(3);
    expect(h.onDown).not.toHaveBeenCalled();
    expect(clients).toHaveLength(1);
  });

  it('a heartbeat slower than 5 seconds is a loss', async () => {
    const h = makeListener();
    await h.listener.start();
    behaviour.heartbeat = 'hang';
    await vi.advanceTimersByTimeAsync(19_999);
    expect(h.onDown).not.toHaveBeenCalled();
    expect(h.listener.backendPid()).toBe(4242);
    await vi.advanceTimersByTimeAsync(1);
    expect(h.onDown).toHaveBeenCalledTimes(1);
    expect(client(0).ended).toBe(true);
    expect(h.listener.backendPid()).toBeNull();
    const down = linesWith(h.lines, 'realtime.listen.down');
    expect(down).toEqual([expect.objectContaining({ attempt: 0, errorClass: 'heartbeat' })]);
  });

  it('a heartbeat that fails is a loss and leaves no unhandled rejection', async () => {
    const h = makeListener();
    await h.listener.start();
    behaviour.heartbeat = 'fail';
    await vi.advanceTimersByTimeAsync(15_000);
    expect(h.onDown).toHaveBeenCalledTimes(1);
    expect(client(0).ended).toBe(true);
    expect(h.listener.backendPid()).toBeNull();
  });

  it('an error then an end is one loss', async () => {
    const h = makeListener();
    await h.listener.start();
    const first = client(0);
    first.emit('error', new FakeClientError('terminating connection'));
    first.emit('end');
    expect(h.onDown).toHaveBeenCalledTimes(1);
    expect(first.ended).toBe(true);
    const down = linesWith(h.lines, 'realtime.listen.down');
    expect(down).toHaveLength(1);
    expect(down[0]).toEqual(
      expect.objectContaining({ level: 'warn', attempt: 0, errorClass: 'FakeClientError' }),
    );
    await vi.advanceTimersByTimeAsync(10_000);
    // One reconnect, which succeeds.
    expect(clients).toHaveLength(2);
    expect(h.lines.join('\n')).not.toContain('terminating connection');
    expect(h.lines.join('\n')).not.toContain('SECRETMARK');
  });

  it('an end alone is a loss', async () => {
    const h = makeListener();
    await h.listener.start();
    client(0).emit('end');
    expect(h.onDown).toHaveBeenCalledTimes(1);
    expect(linesWith(h.lines, 'realtime.listen.down')).toEqual([
      expect.objectContaining({ attempt: 0, errorClass: 'end' }),
    ]);
  });

  it('reconnects after the jittered backoff', async () => {
    const h = makeListener({ random: () => 0 });
    await h.listener.start();
    behaviour.connect = 'fail';
    client(0).emit('error', new FakeClientError('gone'));
    await vi.advanceTimersByTimeAsync(499);
    expect(clients).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(clients).toHaveLength(2);
    const gaps = [1_000, 2_000, 4_000, 8_000, 15_000, 15_000, 15_000];
    for (const gap of gaps) {
      const before = clients.length;
      await vi.advanceTimersByTimeAsync(gap - 1);
      expect(clients).toHaveLength(before);
      await vi.advanceTimersByTimeAsync(1);
      expect(clients).toHaveLength(before + 1);
    }
    expect(h.onDown).toHaveBeenCalledTimes(1);
    expect(linesWith(h.lines, 'realtime.listen.down').map((line) => line.attempt)).toEqual([
      0, 1, 2, 3, 4, 5, 6, 7, 8,
    ]);
  });

  it('reconnects after almost the full delay when random is close to 1', async () => {
    const h = makeListener({ random: () => 0.999 });
    await h.listener.start();
    client(0).emit('error', new FakeClientError('gone'));
    await vi.advanceTimersByTimeAsync(998);
    expect(clients).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(clients).toHaveLength(2);
  });

  it('a successful reconnect listens again, resets the attempt and calls onUp(true)', async () => {
    const h = makeListener({ random: () => 0 });
    await h.listener.start();
    behaviour.connect = 'fail';
    client(0).emit('error', new FakeClientError('gone'));
    await vi.advanceTimersByTimeAsync(500); // attempt 0 fails
    await vi.advanceTimersByTimeAsync(1_000); // attempt 1 fails
    expect(clients).toHaveLength(3);
    behaviour.connect = 'ok';
    behaviour.nextPid = 5151;
    await vi.advanceTimersByTimeAsync(2_000); // attempt 2 succeeds
    expect(clients).toHaveLength(4);
    expect(lastClient().queries).toEqual([
      'LISTEN "os_events"',
      'select pg_backend_pid()::int as pid',
    ]);
    expect(linesWith(h.lines, 'realtime.listen.up')).toEqual([
      expect.objectContaining({ level: 'info' }),
    ]);
    expect(h.onUp.mock.calls).toEqual([[false], [true]]);
    expect(h.listener.backendPid()).toBe(5151);
    notify(lastClient(), 'os_events', JSON.stringify(MESSAGE_EVENT));
    expect(h.events).toEqual([MESSAGE_EVENT]);

    lastClient().emit('error', new FakeClientError('gone again'));
    expect(h.onDown).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(499);
    expect(clients).toHaveLength(4);
    await vi.advanceTimersByTimeAsync(1);
    expect(clients).toHaveLength(5);
  });

  it('a failed reconnect does not call onDown again', async () => {
    const h = makeListener({ random: () => 0 });
    await h.listener.start();
    behaviour.listen = 'fail';
    client(0).emit('error', new FakeClientError('gone'));
    await vi.advanceTimersByTimeAsync(500 + 1_000 + 2_000);
    expect(clients).toHaveLength(4);
    expect(clients.slice(1).every((c) => c.ended)).toBe(true);
    expect(h.onDown).toHaveBeenCalledTimes(1);
    expect(h.onUp.mock.calls).toEqual([[false]]);
    expect(h.listener.backendPid()).toBeNull();
  });

  it('an error from a client that is no longer current does nothing', async () => {
    const h = makeListener({ random: () => 0 });
    await h.listener.start();
    const old = client(0);
    old.emit('error', new FakeClientError('gone'));
    await vi.advanceTimersByTimeAsync(500);
    expect(clients).toHaveLength(2);
    expect(h.onUp.mock.calls).toEqual([[false], [true]]);
    old.emit('error', new FakeClientError('late'));
    old.emit('end');
    notify(old, 'os_events', JSON.stringify(MESSAGE_EVENT));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(h.onDown).toHaveBeenCalledTimes(1);
    expect(clients).toHaveLength(2);
    expect(h.events).toEqual([]);
    expect(h.listener.backendPid()).toBe(4242);
  });

  it('start resolves when the database is down at boot', async () => {
    const h = makeListener({ random: () => 0 });
    behaviour.connect = 'fail';
    await expect(h.listener.start()).resolves.toBeUndefined();
    expect(h.onDown).toHaveBeenCalledTimes(1);
    expect(h.onUp).not.toHaveBeenCalled();
    expect(client(0).ended).toBe(true);
    expect(h.listener.backendPid()).toBeNull();
    behaviour.connect = 'ok';
    await vi.advanceTimersByTimeAsync(500);
    expect(clients).toHaveLength(2);
    expect(h.onUp.mock.calls).toEqual([[true]]);
    expect(h.listener.backendPid()).toBe(4242);
  });

  it('stop unlistens, ends and never reconnects', async () => {
    const h = makeListener();
    await h.listener.start();
    await h.listener.stop();
    expect(client(0).queries.at(-1)).toBe('UNLISTEN *');
    expect(client(0).ended).toBe(true);
    expect(h.listener.backendPid()).toBeNull();
    client(0).emit('error', new FakeClientError('after stop'));
    await vi.advanceTimersByTimeAsync(120_000);
    expect(clients).toHaveLength(1);
    expect(client(0).queries.filter((q) => q === 'SELECT 1')).toHaveLength(0);
    expect(h.onDown).not.toHaveBeenCalled();
    await expect(h.listener.stop()).resolves.toBeUndefined();
  });

  it('stop while down cancels the pending reconnect', async () => {
    const h = makeListener({ random: () => 0 });
    await h.listener.start();
    client(0).emit('error', new FakeClientError('gone'));
    await h.listener.stop();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(clients).toHaveLength(1);
    expect(h.onUp.mock.calls).toEqual([[false]]);
  });
});
