import { EventEmitter } from 'node:events';
import type { Db } from '@citizenrun/db';
import { WsAnyServerFrameSchema, createLogger } from '@citizenrun/shared';
import type { OsEvent } from '@citizenrun/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { countUnreadMessages } from '../services/messages/unread.ts';
import { countUnreadNotifications } from '../services/notifications/unread.ts';
import { createHub } from './hub.ts';
import type { Hub, HubSocket } from './hub.ts';
import { selectLiveSessionIds } from './hub-queries.ts';

// L-realtime-hub against fake sockets and mocked count and session queries, on fake timers.

vi.mock('../services/messages/unread.ts', () => ({ countUnreadMessages: vi.fn() }));
vi.mock('../services/notifications/unread.ts', () => ({ countUnreadNotifications: vi.fn() }));
vi.mock('./hub-queries.ts', () => ({ selectLiveSessionIds: vi.fn() }));
vi.mock('../services/rooms/watch.ts', () => ({
  groupMemberIds: () => Promise.resolve([]),
  stillWatching: (_db: Db, { userIds }: { userIds: readonly string[] }) =>
    Promise.resolve(new Set(userIds)),
  watchableRevision: () => Promise.resolve(4),
}));

const countMessages = vi.mocked(countUnreadMessages);
const countNotifications = vi.mocked(countUnreadNotifications);
const liveSessions = vi.mocked(selectLiveSessionIds);

class FakeSocket extends EventEmitter {
  readyState = 1;
  bufferedAmount = 0;
  readonly sent: string[] = [];
  pings = 0;
  closedWith: number | null = null;
  terminated = false;
  /** Answers each ping with a pong, as a live client does. */
  autoPong = true;
  /** A close that never reports `close`. */
  silent = false;
  private closeEmitted = false;

  send(data: string): void {
    this.sent.push(data);
  }

  ping(): void {
    this.pings += 1;
    if (this.autoPong) {
      queueMicrotask(() => this.emit('pong'));
    }
  }

  close(code: number): void {
    if (this.readyState !== 1) {
      return;
    }
    this.closedWith = code;
    this.readyState = 2;
    if (!this.silent) {
      queueMicrotask(() => {
        this.finish();
      });
    }
  }

  terminate(): void {
    if (this.readyState === 3) {
      return;
    }
    this.terminated = true;
    this.readyState = 3;
    queueMicrotask(() => {
      this.finish();
    });
  }

  /** The client closes the socket. */
  clientClose(): void {
    this.readyState = 3;
    this.finish();
  }

  frame(text: string): void {
    this.emit('message', Buffer.from(text, 'utf8'), false);
  }

  get isOpen(): boolean {
    return this.readyState === 1;
  }

  private finish(): void {
    if (this.closeEmitted) {
      return;
    }
    this.closeEmitted = true;
    this.readyState = 3;
    this.emit('close');
  }
}

const USER_A = '0195a7e0-0000-7000-8000-00000000000a';
const USER_B = '0195a7e0-0000-7000-8000-00000000000b';
const SESSION_1 = '0195a7e0-0000-7000-8000-000000000001';
const SESSION_2 = '0195a7e0-0000-7000-8000-000000000002';
const SESSION_3 = '0195a7e0-0000-7000-8000-000000000003';
const CONVERSATION = '0195a7e0-0000-7000-8000-0000000000c1';
const MESSAGE = '0195a7e0-0000-7000-8000-0000000000e1';

// The unread count reads its switches; it is mocked too.
const flags = { isOn: () => Promise.resolve(false) };
const db = {} as Db; // the count and session queries are mocked and never read it

let lines: string[] = [];
let hubs: Hub[] = [];

function makeHub(): Hub {
  const logger = createLogger({
    service: 'api',
    level: 'debug',
    sink: (line) => {
      lines.push(line);
    },
  });
  const hub = createHub({
    db,
    logger,
    now: () => new Date(),
    flags,
  });
  hubs.push(hub);
  return hub;
}

function open(hub: Hub, userId: string, sessionId: string = SESSION_1): FakeSocket {
  const socket = new FakeSocket();
  hub.add(socket as unknown as HubSocket, { userId, sessionId }); // FakeSocket implements the members HubSocket picks
  return socket;
}

function openMany(hub: Hub, userId: string, count: number): FakeSocket[] {
  return Array.from({ length: count }, () => open(hub, userId));
}

function linesWith(event: string): Record<string, unknown>[] {
  return lines
    .map((line): Record<string, unknown> => {
      const parsed: unknown = JSON.parse(line);
      return parsed !== null && typeof parsed === 'object' ? { ...parsed } : {};
    })
    .filter((line) => line.event === event);
}

/** Runs the microtasks queued so far (close events, pongs, count queries). */
async function settle(): Promise<void> {
  await vi.advanceTimersByTimeAsync(0);
}

const unread: OsEvent = { u: USER_A, t: 'unread' };
const notification: OsEvent = { u: USER_A, t: 'notification' };

beforeEach(() => {
  vi.useFakeTimers();
  lines = [];
  hubs = [];
  countMessages.mockReset();
  countNotifications.mockReset();
  liveSessions.mockReset();
  countMessages.mockResolvedValue({ messages: 3, requests: 1 });
  countNotifications.mockResolvedValue(7);
  liveSessions.mockResolvedValue(new Set([SESSION_1, SESSION_2, SESSION_3]));
});

afterEach(async () => {
  for (const hub of hubs) {
    const done = hub.shutdown();
    await vi.advanceTimersByTimeAsync(10_000);
    await done;
  }
  vi.useRealTimers();
});

describe('createHub', () => {
  describe('the socket cap', () => {
    it('a sixth socket closes the oldest with 4409', async () => {
      const hub = makeHub();
      const sockets = openMany(hub, USER_A, 5);
      const sixth = open(hub, USER_A);
      await settle();
      expect(sockets[0]?.closedWith).toBe(4409);
      for (const socket of [...sockets.slice(1), sixth]) {
        expect(socket.isOpen).toBe(true);
      }
      const seventh = open(hub, USER_A);
      await settle();
      expect(sockets[1]?.closedWith).toBe(4409);
      expect(seventh.isOpen).toBe(true);
      expect([...sockets.slice(2), sixth, seventh].every((s) => s.isOpen)).toBe(true);
    });

    it('sockets of another user do not count toward the cap', async () => {
      const hub = makeHub();
      const sockets = [...openMany(hub, USER_A, 5), ...openMany(hub, USER_B, 5)];
      await settle();
      expect(sockets.every((socket) => socket.isOpen)).toBe(true);
    });
  });

  it('a closed socket leaves the registry', async () => {
    const hub = makeHub();
    const kept = open(hub, USER_A);
    const gone = open(hub, USER_A);
    // The close event alone removes it, whatever its state says.
    gone.emit('close');
    hub.handle({ u: USER_A, t: 'message', c: CONVERSATION, m: MESSAGE });
    expect(gone.sent).toEqual([]);
    expect(kept.sent).toHaveLength(1);
    // Four more make five with the kept one, the oldest: the closed one no longer counts.
    openMany(hub, USER_A, 4);
    await settle();
    expect(kept.isOpen).toBe(true);
  });

  describe('fan-out', () => {
    it('message, read and request become their frames', () => {
      const hub = makeHub();
      const mine = [open(hub, USER_A), open(hub, USER_A, SESSION_2)];
      const other = open(hub, USER_B);
      hub.handle({ u: USER_A, t: 'message', c: CONVERSATION, m: MESSAGE });
      hub.handle({ u: USER_A, t: 'read', c: CONVERSATION, m: MESSAGE });
      hub.handle({ u: USER_A, t: 'request', c: CONVERSATION });
      for (const socket of mine) {
        expect(socket.sent).toEqual([
          `{"type":"message","conversationId":"${CONVERSATION}","messageId":"${MESSAGE}"}`,
          `{"type":"read","conversationId":"${CONVERSATION}","messageId":"${MESSAGE}"}`,
          `{"type":"request","conversationId":"${CONVERSATION}"}`,
        ]);
      }
      expect(other.sent).toEqual([]);
    });

    it('an event for a user with no socket here does nothing', async () => {
      const hub = makeHub();
      const other = open(hub, USER_B);
      hub.handle({ u: USER_A, t: 'message', c: CONVERSATION, m: MESSAGE });
      hub.handle(unread);
      hub.handle(notification);
      hub.handle({ u: USER_A, t: 'session_ended' });
      await vi.advanceTimersByTimeAsync(1_000);
      expect(other.sent).toEqual([]);
      expect(other.isOpen).toBe(true);
      expect(countMessages).not.toHaveBeenCalled();
      expect(countNotifications).not.toHaveBeenCalled();
    });

    it('nothing is sent to a socket that is not open', () => {
      const hub = makeHub();
      const socket = open(hub, USER_A);
      socket.readyState = 2;
      hub.handle({ u: USER_A, t: 'message', c: CONVERSATION, m: MESSAGE });
      expect(socket.sent).toEqual([]);
    });

    it('a socket with more than 65,536 bytes buffered is terminated', async () => {
      const hub = makeHub();
      const stuck = open(hub, USER_A);
      const atLimit = open(hub, USER_A, SESSION_2);
      stuck.bufferedAmount = 65_537;
      atLimit.bufferedAmount = 65_536;
      hub.handle({ u: USER_A, t: 'request', c: CONVERSATION });
      expect(stuck.terminated).toBe(true);
      expect(stuck.sent).toEqual([]);
      expect(atLimit.terminated).toBe(false);
      expect(atLimit.sent).toHaveLength(1);
      expect(linesWith('realtime.socket_terminated')).toEqual([
        expect.objectContaining({ level: 'warn', userId: USER_A, reason: 'buffer' }),
      ]);
      await settle();
      hub.handle({ u: USER_A, t: 'request', c: CONVERSATION });
      expect(stuck.sent).toEqual([]);
    });
  });

  describe('coalesced counts', () => {
    it('two unread events within 250 ms give one frame', async () => {
      const hub = makeHub();
      const socket = open(hub, USER_A);
      hub.handle(unread);
      await vi.advanceTimersByTimeAsync(100);
      hub.handle(unread);
      await vi.advanceTimersByTimeAsync(149);
      expect(socket.sent).toEqual([]);
      expect(countMessages).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(socket.sent).toEqual(['{"type":"unread","messages":3,"requests":1}']);
      expect(countMessages).toHaveBeenCalledTimes(1);
      expect(countMessages).toHaveBeenCalledWith(db, USER_A);
      await vi.advanceTimersByTimeAsync(1_000);
      expect(socket.sent).toHaveLength(1);
    });

    it('an unread event after the window gives a second frame', async () => {
      const hub = makeHub();
      const socket = open(hub, USER_A);
      hub.handle(unread);
      await vi.advanceTimersByTimeAsync(300);
      countMessages.mockResolvedValue({ messages: 4, requests: 0 });
      hub.handle(unread);
      await vi.advanceTimersByTimeAsync(250);
      expect(socket.sent).toEqual([
        '{"type":"unread","messages":3,"requests":1}',
        '{"type":"unread","messages":4,"requests":0}',
      ]);
      expect(countMessages).toHaveBeenCalledTimes(2);
    });

    it('notification counts coalesce on their own timer', async () => {
      const hub = makeHub();
      const socket = open(hub, USER_A);
      hub.handle(unread);
      hub.handle(notification);
      hub.handle(notification);
      await vi.advanceTimersByTimeAsync(249);
      expect(socket.sent).toEqual([]);
      await vi.advanceTimersByTimeAsync(1);
      expect([...socket.sent].sort()).toEqual([
        '{"type":"notification","unreadNotifications":7}',
        '{"type":"unread","messages":3,"requests":1}',
      ]);
      expect(countMessages).toHaveBeenCalledTimes(1);
      expect(countNotifications).toHaveBeenCalledTimes(1);
      expect(countNotifications).toHaveBeenCalledWith(db, USER_A, flags, expect.any(Date), {
        hasChats: false,
      });
    });

    it('two apps of one person, an older and a newer, each get the count of what they list', async () => {
      countNotifications.mockImplementation((_db, _user, _flags, _now, reader) =>
        Promise.resolve(reader?.hasChats === true ? 5 : 4),
      );
      const hub = makeHub();
      const older = open(hub, USER_A);
      const newer = new FakeSocket();
      hub.add(newer as unknown as HubSocket, {
        userId: USER_A,
        sessionId: SESSION_2,
        reader: { hasChats: true },
      });
      hub.handle(notification);
      await vi.advanceTimersByTimeAsync(250);
      expect(older.sent).toEqual(['{"type":"notification","unreadNotifications":4}']);
      expect(newer.sent).toEqual(['{"type":"notification","unreadNotifications":5}']);
      expect(countNotifications).toHaveBeenCalledTimes(2);
    });

    it('the counts are read when the window ends', async () => {
      const hub = makeHub();
      const socket = open(hub, USER_A);
      hub.handle(unread);
      await vi.advanceTimersByTimeAsync(100);
      // A later write in the window: the frame carries the state after it.
      countMessages.mockResolvedValue({ messages: 9, requests: 2 });
      hub.handle(unread);
      await vi.advanceTimersByTimeAsync(150);
      expect(socket.sent).toEqual(['{"type":"unread","messages":9,"requests":2}']);
    });

    it('the counts go to the sockets that exist when the window ends', async () => {
      const hub = makeHub();
      const leaving = open(hub, USER_A);
      hub.handle(unread);
      await vi.advanceTimersByTimeAsync(100);
      const joining = open(hub, USER_A, SESSION_2);
      leaving.clientClose();
      await vi.advanceTimersByTimeAsync(150);
      expect(joining.sent).toEqual(['{"type":"unread","messages":3,"requests":1}']);
      expect(leaving.sent).toEqual([]);
    });

    it('no count is read when the user has no socket left at the end of the window', async () => {
      const hub = makeHub();
      const leaving = open(hub, USER_A);
      hub.handle(unread);
      hub.handle(notification);
      leaving.clientClose();
      await vi.advanceTimersByTimeAsync(250);
      expect(countMessages).not.toHaveBeenCalled();
      expect(countNotifications).not.toHaveBeenCalled();
    });

    it('a count failure sends nothing and logs realtime.count_failed', async () => {
      const hub = makeHub();
      const socket = open(hub, USER_A);
      countMessages.mockRejectedValue(new RangeError('PRIVMARK in the error text'));
      countNotifications.mockRejectedValue(new Error('down'));
      hub.handle(unread);
      hub.handle(notification);
      await vi.advanceTimersByTimeAsync(250);
      expect(socket.sent).toEqual([]);
      expect(socket.isOpen).toBe(true);
      const failed = linesWith('realtime.count_failed');
      expect(failed).toHaveLength(2);
      expect(failed).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            level: 'warn',
            userId: USER_A,
            kind: 'unread',
            errorClass: 'RangeError',
          }),
          expect.objectContaining({ userId: USER_A, kind: 'notification', errorClass: 'Error' }),
        ]),
      );
      expect(lines.join('\n')).not.toContain('PRIVMARK');
    });
  });

  describe('session_ended', () => {
    it("session_ended with s closes only that session's sockets with 4401", async () => {
      const hub = makeHub();
      const ended = [open(hub, USER_A, SESSION_1), open(hub, USER_A, SESSION_1)];
      const kept = open(hub, USER_A, SESSION_2);
      const other = open(hub, USER_B, SESSION_1);
      hub.handle({ u: USER_A, t: 'session_ended', s: SESSION_1 });
      await settle();
      expect(ended.map((socket) => socket.closedWith)).toEqual([4401, 4401]);
      expect(kept.isOpen).toBe(true);
      expect(other.isOpen).toBe(true);
      expect([...ended, kept].every((socket) => socket.sent.length === 0)).toBe(true);
    });

    it('session_ended without s closes every socket of the user with 4401', async () => {
      const hub = makeHub();
      const mine = [open(hub, USER_A, SESSION_1), open(hub, USER_A, SESSION_2)];
      const other = open(hub, USER_B, SESSION_3);
      hub.handle({ u: USER_A, t: 'session_ended' });
      await settle();
      expect(mine.map((socket) => socket.closedWith)).toEqual([4401, 4401]);
      expect(other.isOpen).toBe(true);
    });
  });

  describe('heartbeat', () => {
    it('pings every 30 seconds', async () => {
      const hub = makeHub();
      const sockets = [open(hub, USER_A), open(hub, USER_B)];
      await vi.advanceTimersByTimeAsync(29_999);
      expect(sockets.map((socket) => socket.pings)).toEqual([0, 0]);
      await vi.advanceTimersByTimeAsync(1);
      expect(sockets.map((socket) => socket.pings)).toEqual([1, 1]);
    });

    it('a socket that missed the last ping is terminated at the next tick', async () => {
      const hub = makeHub();
      const silent = open(hub, USER_A);
      silent.autoPong = false;
      const alive = open(hub, USER_A, SESSION_2);
      await vi.advanceTimersByTimeAsync(30_000);
      expect(silent.terminated).toBe(false);
      await vi.advanceTimersByTimeAsync(30_000);
      expect(silent.terminated).toBe(true);
      expect(alive.terminated).toBe(false);
      expect(alive.isOpen).toBe(true);
      expect(alive.pings).toBe(2);
    });
  });

  describe('session re-check', () => {
    it('the re-check runs every 5 minutes with one query and closes dead sessions with 4401', async () => {
      const hub = makeHub();
      const live = [open(hub, USER_A, SESSION_1), open(hub, USER_A, SESSION_1)];
      const dead = open(hub, USER_B, SESSION_2);
      liveSessions.mockResolvedValue(new Set([SESSION_1]));
      await vi.advanceTimersByTimeAsync(299_999);
      expect(liveSessions).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(liveSessions).toHaveBeenCalledTimes(1);
      const [queriedDb, ids] = liveSessions.mock.calls[0] ?? [];
      expect(queriedDb).toBe(db);
      expect([...(ids ?? [])].sort()).toEqual([SESSION_1, SESSION_2]);
      expect(dead.closedWith).toBe(4401);
      expect(live.every((socket) => socket.isOpen)).toBe(true);
    });

    it('a re-check failure keeps the sockets', async () => {
      const hub = makeHub();
      const sockets = [open(hub, USER_A, SESSION_1), open(hub, USER_B, SESSION_2)];
      liveSessions.mockRejectedValue(new TypeError('query failed'));
      await expect(hub.runSessionRecheck()).resolves.toBeUndefined();
      expect(sockets.every((socket) => socket.isOpen)).toBe(true);
      expect(linesWith('realtime.recheck_failed')).toEqual([
        expect.objectContaining({ level: 'warn', errorClass: 'TypeError' }),
      ]);
    });

    it('a re-check with no socket makes no query', async () => {
      const hub = makeHub();
      await hub.runSessionRecheck();
      expect(liveSessions).not.toHaveBeenCalled();
    });
  });

  describe('client frames', () => {
    it('a ping gets a pong with the same id', () => {
      const hub = makeHub();
      const socket = open(hub, USER_A);
      socket.frame('{"type":"ping","id":7}');
      expect(socket.sent).toEqual(['{"type":"pong","id":7}']);
      expect(socket.isOpen).toBe(true);
    });

    it('a frame that is not a ping closes with 4400', () => {
      const hub = makeHub();
      const texts = [
        'not json',
        '{"type":"pong","id":1}',
        '{"type":"ping","id":2147483648}',
        '{"type":"ping","id":-1}',
        '{"type":"ping","id":1.5}',
      ];
      for (const text of texts) {
        const socket = open(hub, USER_A);
        socket.frame(text);
        expect(socket.closedWith).toBe(4400);
        expect(socket.sent).toEqual([]);
      }
      const binary = open(hub, USER_A);
      binary.emit('message', Buffer.from('{"type":"ping","id":1}', 'utf8'), true);
      expect(binary.closedWith).toBe(4400);
      expect(binary.sent).toEqual([]);
    });

    it('the 21st frame within 60 seconds closes with 4429', async () => {
      const hub = makeHub();
      const flood = open(hub, USER_A);
      for (let id = 0; id < 20; id += 1) {
        flood.frame(`{"type":"ping","id":${String(id)}}`);
      }
      expect(flood.sent).toHaveLength(20);
      expect(flood.isOpen).toBe(true);
      flood.frame('{"type":"ping","id":20}');
      expect(flood.closedWith).toBe(4429);
      expect(flood.sent).toHaveLength(20);

      const paced = open(hub, USER_A, SESSION_2);
      for (let id = 0; id < 20; id += 1) {
        paced.frame(`{"type":"ping","id":${String(id)}}`);
      }
      await vi.advanceTimersByTimeAsync(61_000);
      for (let id = 20; id < 40; id += 1) {
        paced.frame(`{"type":"ping","id":${String(id)}}`);
      }
      expect(paced.isOpen).toBe(true);
      expect(paced.sent).toHaveLength(40);
    });

    it('invalid frames count toward the limit', () => {
      const hub = makeHub();
      // Each bad frame closes its socket, so the count is shown on frames after a close.
      const socket = open(hub, USER_A);
      for (let id = 0; id < 20; id += 1) {
        socket.frame(`{"type":"ping","id":${String(id)}}`);
      }
      socket.emit('message', Buffer.from('garbage', 'utf8'), false);
      expect(socket.closedWith).toBe(4429);
    });
  });

  describe('rooms', () => {
    const watch = (seq: number) =>
      `{"type":"watch","roomId":"${CONVERSATION}","seq":${String(seq)}}`;

    it('a room is watched, told about, left and shut', async () => {
      const hub = makeHub();
      const reader = open(hub, USER_A);
      const older = open(hub, USER_B);
      reader.frame(watch(1));
      await settle();
      hub.handle({ t: 'room', r: CONVERSATION, v: 5 });
      await vi.advanceTimersByTimeAsync(250);
      hub.handle({ u: USER_A, t: 'rooms_reset' });
      hub.handle({ u: USER_A, t: 'room_out', r: CONVERSATION });
      expect(reader.sent).toEqual([
        `{"type":"watching","roomId":"${CONVERSATION}","seq":1,"revision":4,"spreadMs":250}`,
        `{"type":"room","roomId":"${CONVERSATION}","revision":5,"spreadMs":250}`,
        '{"type":"rooms_reset"}',
        `{"type":"room_out","roomId":"${CONVERSATION}"}`,
      ]);
      // An app that never opened a room knows none of these frames.
      hub.handle({ u: USER_B, t: 'rooms_reset' });
      hub.handle({ u: USER_B, t: 'room_out', r: CONVERSATION });
      hub.handle({ t: 'room_shut', r: CONVERSATION });
      expect(older.sent).toEqual([]);
    });

    it('opening rooms has a number of its own beside the pings', async () => {
      const hub = makeHub();
      const socket = open(hub, USER_A);
      for (let seq = 0; seq < 30; seq += 1) {
        socket.frame(watch(seq));
      }
      for (let id = 0; id < 20; id += 1) {
        socket.frame(`{"type":"ping","id":${String(id)}}`);
      }
      await settle();
      expect(socket.isOpen).toBe(true);
      socket.frame(watch(31));
      expect(socket.closedWith).toBe(4429);
    });
  });

  it('says of protected chats which one and where, to the people named alone', () => {
    const hub = makeHub();
    const [one, other] = [open(hub, USER_A), open(hub, USER_B)];
    const chat = CONVERSATION;
    hub.handle({ u: [USER_A], t: 'chat_queue', q: chat, h: 7 });
    hub.handle({ u: USER_A, t: 'chat_devices' });
    hub.handle({ u: USER_A, t: 'chat_out', q: chat });
    hub.handle({ u: USER_A, t: 'chat_read', q: chat, m: MESSAGE, o: true });
    hub.handle({ u: USER_A, t: 'chat_cleared', q: chat, h: 7 });
    const frames = one.sent.map((frame) => WsAnyServerFrameSchema.parse(JSON.parse(frame)));
    expect(frames).toEqual([
      { type: 'chat_queue', chat, head: 7 },
      { type: 'chat_devices' },
      { type: 'chat_out', chat },
      { type: 'chat_read', chat, message: MESSAGE, isOwn: true },
      { type: 'chat_cleared', chat, place: 7 },
    ]);
    expect(other.sent).toEqual([]);
  });

  it('says of what somebody did themselves that it is their own, to them alone', () => {
    const hub = makeHub();
    const [here, there, other] = [
      open(hub, USER_A),
      open(hub, USER_A, SESSION_2),
      open(hub, USER_B),
    ];
    const chat = CONVERSATION;
    hub.handle({ u: [USER_A, USER_B], t: 'chat_queue', q: chat, h: 7, o: USER_A });
    const frame = { type: 'chat_queue', chat, head: 7 };
    for (const socket of [here, there]) {
      expect(socket.sent.map((one): unknown => JSON.parse(one))).toEqual([{ ...frame, own: true }]);
    }
    expect(other.sent.map((one): unknown => JSON.parse(one))).toEqual([frame]);
  });

  describe('listener state', () => {
    it('a listener down for 10 seconds closes every socket with 1013 and stops accepting', async () => {
      const hub = makeHub();
      const sockets = [open(hub, USER_A), open(hub, USER_A, SESSION_2), open(hub, USER_B)];
      hub.listenerDown();
      await vi.advanceTimersByTimeAsync(9_999);
      expect(sockets.every((socket) => socket.isOpen)).toBe(true);
      expect(hub.isAccepting()).toBe(true);
      await vi.advanceTimersByTimeAsync(1);
      expect(sockets.map((socket) => socket.closedWith)).toEqual([1013, 1013, 1013]);
      expect(hub.isAccepting()).toBe(false);
      const late = open(hub, USER_A);
      expect(late.closedWith).toBe(1013);
    });

    it('a second listenerDown does not restart the grace', async () => {
      const hub = makeHub();
      const socket = open(hub, USER_A);
      hub.listenerDown();
      await vi.advanceTimersByTimeAsync(6_000);
      hub.listenerDown();
      await vi.advanceTimersByTimeAsync(4_000);
      expect(socket.closedWith).toBe(1013);
    });

    it('a listener back within 10 seconds closes nothing and sends resync', async () => {
      const hub = makeHub();
      const sockets = [open(hub, USER_A), open(hub, USER_B)];
      hub.listenerDown();
      await vi.advanceTimersByTimeAsync(5_000);
      hub.listenerUp(true);
      await vi.advanceTimersByTimeAsync(15_000);
      for (const socket of sockets) {
        expect(socket.isOpen).toBe(true);
        expect(socket.sent).toEqual(['{"type":"resync"}']);
      }
      expect(hub.isAccepting()).toBe(true);
    });

    it('listenerUp(true) after the grace accepts again and sends resync to the sockets added since', async () => {
      const hub = makeHub();
      const before = open(hub, USER_A);
      hub.listenerDown();
      await vi.advanceTimersByTimeAsync(10_000);
      expect(before.closedWith).toBe(1013);
      hub.listenerUp(true);
      expect(hub.isAccepting()).toBe(true);
      expect(before.sent).toEqual([]);
      const since = open(hub, USER_A, SESSION_2);
      expect(since.isOpen).toBe(true);
      hub.listenerDown();
      await vi.advanceTimersByTimeAsync(2_000);
      hub.listenerUp(true);
      expect(since.sent).toEqual(['{"type":"resync"}']);
      expect(before.sent).toEqual([]);
    });

    it('listenerUp(false) sends no resync', () => {
      const hub = makeHub();
      const socket = open(hub, USER_A);
      hub.listenerUp(false);
      expect(socket.sent).toEqual([]);
    });
  });

  describe('shutdown', () => {
    it('shutdown closes every socket with 1001 and stops the timers', async () => {
      const hub = makeHub();
      const sockets = [open(hub, USER_A), open(hub, USER_B)];
      hub.handle(unread);
      const first = hub.shutdown();
      expect(hub.shutdown()).toBe(first);
      await first;
      expect(sockets.map((socket) => socket.closedWith)).toEqual([1001, 1001]);
      expect(hub.isAccepting()).toBe(false);
      await vi.advanceTimersByTimeAsync(10 * 60_000);
      expect(sockets.map((socket) => socket.pings)).toEqual([0, 0]);
      expect(liveSessions).not.toHaveBeenCalled();
      expect(countMessages).not.toHaveBeenCalled();
      const late = open(hub, USER_A);
      expect(late.closedWith).toBe(1001);
    });

    it('shutdown terminates a socket that never reports close', async () => {
      const hub = makeHub();
      const stuck = open(hub, USER_A);
      stuck.silent = true;
      const polite = open(hub, USER_B);
      let resolved = false;
      void hub.shutdown().then(() => {
        resolved = true;
      });
      await vi.advanceTimersByTimeAsync(4_999);
      expect(polite.closedWith).toBe(1001);
      expect(stuck.closedWith).toBe(1001);
      expect(stuck.terminated).toBe(false);
      expect(resolved).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(stuck.terminated).toBe(true);
      expect(polite.terminated).toBe(false);
      expect(resolved).toBe(true);
    });

    it('shutdown with no socket resolves at once', async () => {
      const hub = makeHub();
      await expect(hub.shutdown()).resolves.toBeUndefined();
    });
  });
});
