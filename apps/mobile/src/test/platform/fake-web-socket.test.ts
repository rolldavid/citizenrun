import { describe, expect, it, vi } from 'vitest';

import { FakeWebSocket } from './fake-web-socket';
import { resetPlatformFakes } from './index';
import { session, sessionFake } from './session';

const SOCKET_URL = 'ws://api.test/v1/ws';

function closeCodeOf(event: unknown): number {
  const code: unknown = Reflect.get(event as object, 'code');
  if (typeof code !== 'number') {
    throw new Error('not a close event');
  }
  return code;
}

describe('FakeWebSocket', () => {
  it('starts connecting with the DOM constants and nothing recorded', () => {
    const socket = new FakeWebSocket(SOCKET_URL);
    expect(socket.url).toBe(SOCKET_URL);
    expect(socket.readyState).toBe(0);
    expect([socket.CONNECTING, socket.OPEN, socket.CLOSING, socket.CLOSED]).toEqual([0, 1, 2, 3]);
    expect([
      FakeWebSocket.CONNECTING,
      FakeWebSocket.OPEN,
      FakeWebSocket.CLOSING,
      FakeWebSocket.CLOSED,
    ]).toEqual([0, 1, 2, 3]);
    expect(socket.sent).toEqual([]);
    expect(socket.closedWith).toBeNull();
    expect(socket.closeCalled).toBe(false);
    expect([socket.onopen, socket.onmessage, socket.onclose, socket.onerror]).toEqual([
      null,
      null,
      null,
      null,
    ]);
  });

  it('serverOpen calls onopen and sets OPEN', () => {
    const socket = new FakeWebSocket(SOCKET_URL);
    const states: number[] = [];
    socket.onopen = () => {
      states.push(socket.readyState);
    };
    socket.serverOpen();
    expect(states).toEqual([1]);
    expect(socket.readyState).toBe(FakeWebSocket.OPEN);
  });

  it('serverSend delivers JSON text to onmessage', () => {
    const socket = new FakeWebSocket(SOCKET_URL);
    socket.serverOpen();
    const received: unknown[] = [];
    socket.onmessage = (event) => {
      received.push(event.data);
    };
    socket.serverSend({ type: 'unread', messages: 2, requests: 0 });
    socket.serverSend('not json');
    expect(received).toEqual(['{"type":"unread","messages":2,"requests":0}', 'not json']);
  });

  it('serverClose delivers the code to onclose', () => {
    const socket = new FakeWebSocket(SOCKET_URL);
    socket.serverOpen();
    const codes: number[] = [];
    socket.onclose = (event) => {
      codes.push(event.code);
      expect(event.reason).toBe('');
      expect(event.wasClean).toBe(true);
    };
    socket.serverClose(4401);
    expect(codes).toEqual([4401]);
    expect(socket.readyState).toBe(FakeWebSocket.CLOSED);
    // the server closed it: the app asked for nothing
    expect(socket.closeCalled).toBe(false);
    expect(socket.closedWith).toBeNull();
  });

  it('failOpen delivers error, then close with 1006', () => {
    const socket = new FakeWebSocket(SOCKET_URL);
    const seen: string[] = [];
    socket.onerror = () => {
      seen.push('error:' + String(socket.readyState));
    };
    socket.onclose = (event) => {
      seen.push('close:' + String(event.code) + ':' + String(socket.readyState));
    };
    socket.failOpen();
    expect(seen).toEqual(['error:0', 'close:1006:3']);
  });

  it('close records the code and delivers a close event on the next microtask', async () => {
    const socket = new FakeWebSocket(SOCKET_URL);
    socket.serverOpen();
    const codes: number[] = [];
    socket.onclose = (event) => {
      codes.push(event.code);
    };
    socket.close(4000);
    expect(socket.closeCalled).toBe(true);
    expect(socket.closedWith).toBe(4000);
    expect(socket.readyState).toBe(FakeWebSocket.CLOSED);
    expect(codes).toEqual([]);
    await Promise.resolve();
    expect(codes).toEqual([4000]);

    // Without a code: nothing recorded as the code, and the event carries 1005.
    const plain = new FakeWebSocket(SOCKET_URL);
    const plainCodes: number[] = [];
    plain.onclose = (event) => {
      plainCodes.push(event.code);
    };
    plain.close();
    expect(plain.closeCalled).toBe(true);
    expect(plain.closedWith).toBeNull();
    await Promise.resolve();
    expect(plainCodes).toEqual([1005]);
  });

  it('close delivers its event even on fake timers', async () => {
    vi.useFakeTimers();
    try {
      const socket = new FakeWebSocket(SOCKET_URL);
      const onclose = vi.fn();
      socket.onclose = onclose;
      socket.close(1000);
      await Promise.resolve();
      expect(onclose).toHaveBeenCalledTimes(1);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('send throws before open and records after it', () => {
    const socket = new FakeWebSocket(SOCKET_URL);
    expect(() => {
      socket.send('{"type":"ping","id":1}');
    }).toThrow('InvalidStateError');
    expect(socket.sent).toEqual([]);
    socket.serverOpen();
    socket.send('{"type":"ping","id":1}');
    socket.send('{"type":"ping","id":2}');
    expect(socket.sent).toEqual(['{"type":"ping","id":1}', '{"type":"ping","id":2}']);
    socket.serverClose(1001);
    expect(() => {
      socket.send('{"type":"ping","id":3}');
    }).toThrow('InvalidStateError');
    expect(socket.sent).toHaveLength(2);
  });

  it('addEventListener listeners receive the same events as the on-properties', () => {
    const socket = new FakeWebSocket(SOCKET_URL);
    const order: string[] = [];
    const seen: Record<string, unknown[]> = { open: [], message: [], close: [], error: [] };
    for (const type of ['open', 'message', 'close', 'error'] as const) {
      socket.addEventListener(type, (event) => {
        order.push('listener:' + type);
        seen[type]?.push(event);
      });
    }
    socket.onopen = (event) => {
      order.push('property:open');
      seen['open']?.push(event);
    };
    socket.onmessage = (event) => {
      order.push('property:message');
      seen['message']?.push(event);
    };
    socket.onerror = (event) => {
      order.push('property:error');
      seen['error']?.push(event);
    };
    socket.onclose = (event) => {
      order.push('property:close');
      seen['close']?.push(event);
    };
    socket.serverOpen();
    socket.serverSend({ type: 'resync' });
    socket.failOpen();
    expect(order).toEqual([
      'property:open',
      'listener:open',
      'property:message',
      'listener:message',
      'property:error',
      'listener:error',
      'property:close',
      'listener:close',
    ]);
    for (const events of Object.values(seen)) {
      expect(events).toHaveLength(2);
      expect(events[0]).toBe(events[1]);
    }
    const [message] = seen['message'] ?? [];
    expect(message).toBeInstanceOf(MessageEvent);
    expect((message as MessageEvent).data).toBe('{"type":"resync"}');
    expect(closeCodeOf(seen['close']?.[0])).toBe(1006);
  });

  it('a close event without the CloseEvent global still carries the code', () => {
    vi.stubGlobal('CloseEvent', undefined);
    try {
      const socket = new FakeWebSocket(SOCKET_URL);
      const listener = vi.fn();
      socket.addEventListener('close', listener);
      socket.serverClose(4409);
      const event: unknown = listener.mock.calls[0]?.[0];
      expect(event).toBeInstanceOf(Event);
      expect(closeCodeOf(event)).toBe(4409);
      expect(Reflect.get(event as object, 'reason')).toBe('');
      expect(Reflect.get(event as object, 'wasClean')).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('session fake: openRealtimeSocket', () => {
  it('returns a new FakeWebSocket at the fake origin and records the client header only', () => {
    expect(sessionFake.lastSocket()).toBeNull();
    const first = session.openRealtimeSocket('ios/1.0.0');
    const second = session.openRealtimeSocket('web');
    expect(first).toBeInstanceOf(FakeWebSocket);
    expect(first.url).toBe('ws://api.test/v1/ws');
    expect(first.readyState).toBe(0);
    expect(second).not.toBe(first);
    expect(sessionFake.sockets).toEqual([first, second]);
    expect(sessionFake.lastSocket()).toBe(second);
    expect(sessionFake.calls).toEqual([
      { op: 'openRealtimeSocket', clientHeader: 'ios/1.0.0' },
      { op: 'openRealtimeSocket', clientHeader: 'web' },
    ]);
  });

  it('scriptOpenThrows makes the next calls throw until cleared', () => {
    const failure = new Error('fixture open failure');
    sessionFake.scriptOpenThrows(failure);
    expect(() => session.openRealtimeSocket('ios/1.0.0')).toThrow(failure);
    expect(() => session.openRealtimeSocket('ios/1.0.0')).toThrow(failure);
    expect(sessionFake.lastSocket()).toBeNull();
    sessionFake.scriptOpenThrows(null);
    const socket = session.openRealtimeSocket('ios/1.0.0');
    expect(sessionFake.lastSocket()).toBe(socket);
  });

  it('reset empties the sockets and clears the scripted throw', () => {
    session.openRealtimeSocket('ios/1.0.0');
    sessionFake.scriptOpenThrows(new Error('fixture open failure'));
    resetPlatformFakes();
    expect(sessionFake.sockets).toEqual([]);
    expect(sessionFake.lastSocket()).toBeNull();
    expect(sessionFake.calls).toEqual([]);
    expect(session.openRealtimeSocket('ios/1.0.0')).toBeInstanceOf(FakeWebSocket);
  });
});
