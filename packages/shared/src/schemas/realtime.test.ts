import { z } from 'zod';
import { describe, expect, it } from 'vitest';
import {
  OsEventSchema,
  WsEventSchema,
  WsPingSchema,
  WsClientFrameSchema,
  WsPongSchema,
  WsServerFrameSchema,
  WsWatchSchema,
} from './realtime.ts';

const U = '01890a5d-ac96-774b-bcce-b302099a8057';
const C = '01890a5d-ac96-774b-bcce-b302099a8058';
const M = '01890a5d-ac96-774b-bcce-b302099a8059';
const S = '01890a5d-ac96-774b-bcce-b302099a805a';

const serverFrames = [
  { type: 'message', conversationId: C, messageId: M },
  { type: 'read', conversationId: C, messageId: M },
  { type: 'request', conversationId: C },
  { type: 'notification', unreadNotifications: 1000 },
  { type: 'unread', messages: 3, requests: 100 },
  { type: 'resync' },
  { type: 'pong', id: 7 },
  { type: 'watching', roomId: C, seq: 3, revision: 12, spreadMs: 250 },
  { type: 'watch_refused', seq: 3 },
  { type: 'room', roomId: C, revision: 13, spreadMs: 250 },
  { type: 'room', roomId: C, revision: 13, spreadMs: 250, reset: true },
  { type: 'room_out', roomId: C },
  { type: 'rooms_reset' },
];

describe('socket frames', () => {
  it('every server frame parses', () => {
    expect(serverFrames).toHaveLength(13);
    for (const frame of serverFrames) {
      expect(WsServerFrameSchema.parse(frame), frame.type).toEqual(frame);
    }
    for (const frame of serverFrames.slice(0, 6)) {
      expect(WsEventSchema.parse(frame), frame.type).toEqual(frame);
    }
    expect(WsEventSchema.safeParse({ type: 'pong', id: 7 }).success).toBe(false);
    expect(WsPongSchema.parse({ type: 'pong', id: 7 })).toEqual({ type: 'pong', id: 7 });
  });

  it('an unknown frame type fails', () => {
    expect(WsServerFrameSchema.safeParse({ type: 'typing', conversationId: C }).success).toBe(
      false,
    );
    expect(WsServerFrameSchema.safeParse({ type: 'ping', id: 1 }).success).toBe(false);
  });

  it('a notification count of 1,001 fails', () => {
    expect(
      WsServerFrameSchema.safeParse({ type: 'notification', unreadNotifications: 1001 }).success,
    ).toBe(false);
  });

  it('an unread count of 101 fails', () => {
    expect(
      WsServerFrameSchema.safeParse({ type: 'unread', messages: 101, requests: 0 }).success,
    ).toBe(false);
    expect(
      WsServerFrameSchema.safeParse({ type: 'unread', messages: 0, requests: 101 }).success,
    ).toBe(false);
  });

  it('ping ids are integers from 0 to 2,147,483,647', () => {
    for (const id of [-1, 2147483648, 1.5]) {
      expect(WsPingSchema.safeParse({ type: 'ping', id }).success, String(id)).toBe(false);
    }
    for (const id of [0, 2147483647]) {
      expect(WsPingSchema.parse({ type: 'ping', id })).toEqual({ type: 'ping', id });
    }
    expect(WsPingSchema.safeParse({ type: 'pong', id: 0 }).success).toBe(false);
  });

  it('an app opens one room or none, with a number that grows', () => {
    for (const frame of [
      { type: 'watch', roomId: C, seq: 0 },
      { type: 'watch', roomId: null, seq: 1 },
      { type: 'ping', id: 1 },
    ]) {
      expect(WsClientFrameSchema.parse(frame)).toEqual(frame);
    }
    for (const frame of [
      { type: 'watch', roomId: 'x', seq: 0 },
      { type: 'watch', seq: 0 },
      { type: 'watch', roomId: C, seq: -1 },
      { type: 'watching', roomId: C, seq: 0 },
    ]) {
      expect(WsClientFrameSchema.safeParse(frame).success, JSON.stringify(frame)).toBe(false);
    }
  });

  it('a newer key in a frame is ignored', () => {
    expect(WsServerFrameSchema.parse({ type: 'resync', reason: 'deploy' })).toEqual({
      type: 'resync',
    });
  });

  it('the frame components carry their ids', () => {
    const shapes: [string, z.ZodType][] = [
      ['WsEvent', WsEventSchema],
      ['WsPong', WsPongSchema],
      ['WsServerFrame', WsServerFrameSchema],
      ['WsPing', WsPingSchema],
      ['WsWatch', WsWatchSchema],
      ['WsClientFrame', WsClientFrameSchema],
      ['OsEvent', OsEventSchema],
    ];
    for (const [name, schema] of shapes) {
      expect(z.globalRegistry.get(schema)?.id, name).toBe(name);
    }
  });
});

describe('OsEvent', () => {
  it('os events serialise in the fixed key order', () => {
    expect(JSON.stringify(OsEventSchema.parse({ m: M, c: C, t: 'message', u: U }))).toBe(
      '{"u":"01890a5d-ac96-774b-bcce-b302099a8057","t":"message","c":"01890a5d-ac96-774b-bcce-b302099a8058","m":"01890a5d-ac96-774b-bcce-b302099a8059"}',
    );
    expect(JSON.stringify(OsEventSchema.parse({ c: C, t: 'request', u: U }))).toBe(
      '{"u":"01890a5d-ac96-774b-bcce-b302099a8057","t":"request","c":"01890a5d-ac96-774b-bcce-b302099a8058"}',
    );
  });

  it('os events drop unknown keys', () => {
    expect(
      JSON.stringify(OsEventSchema.parse({ u: U, t: 'message', c: C, m: M, body: 'hello' })),
    ).toBe(
      '{"u":"01890a5d-ac96-774b-bcce-b302099a8057","t":"message","c":"01890a5d-ac96-774b-bcce-b302099a8058","m":"01890a5d-ac96-774b-bcce-b302099a8059"}',
    );
  });

  it('session_ended takes an optional session', () => {
    expect(JSON.stringify(OsEventSchema.parse({ s: S, t: 'session_ended', u: U }))).toBe(
      '{"u":"01890a5d-ac96-774b-bcce-b302099a8057","t":"session_ended","s":"01890a5d-ac96-774b-bcce-b302099a805a"}',
    );
    expect(JSON.stringify(OsEventSchema.parse({ t: 'session_ended', u: U }))).toBe(
      '{"u":"01890a5d-ac96-774b-bcce-b302099a8057","t":"session_ended"}',
    );
  });

  it('an unknown event or a missing id fails', () => {
    expect(OsEventSchema.safeParse({ u: U, t: 'resync' }).success).toBe(false);
    expect(OsEventSchema.safeParse({ u: U, t: 'message', c: C }).success).toBe(false);
    expect(OsEventSchema.safeParse({ u: 'x', t: 'unread' }).success).toBe(false);
  });

  it('a change of a room names nobody', () => {
    expect(JSON.stringify(OsEventSchema.parse({ v: 4, r: C, t: 'room', u: U, m: M }))).toBe(
      `{"t":"room","r":"${C}","v":4}`,
    );
  });

  it('the largest payload is under 160 bytes', () => {
    const events = [
      { u: U, t: 'message', c: C, m: M },
      { u: U, t: 'read', c: C, m: M },
      { u: U, t: 'request', c: C },
      { u: U, t: 'notification' },
      { u: U, t: 'unread' },
      { u: U, t: 'session_ended', s: S },
      { t: 'room', r: C, v: Number.MAX_SAFE_INTEGER, g: 1, z: 1 },
      { u: U, t: 'room_out', r: C },
      { t: 'room_shut', r: C },
      { u: U, t: 'rooms_reset' },
    ];
    for (const event of events) {
      const bytes = new TextEncoder().encode(JSON.stringify(OsEventSchema.parse(event))).length;
      expect(bytes, event.t).toBeLessThan(160);
    }
  });
});
