import { z } from 'zod';
import { describe, expect, it } from 'vitest';
import { WsEventSchema, WsPingSchema, WsPongSchema, WsServerFrameSchema } from './realtime.ts';

const C = '01890a5d-ac96-774b-bcce-b302099a8058';
const M = '01890a5d-ac96-774b-bcce-b302099a8059';

const serverFrames = [
  { type: 'message', conversationId: C, messageId: M },
  { type: 'read', conversationId: C, messageId: M },
  { type: 'request', conversationId: C },
  { type: 'notification', unreadNotifications: 1000 },
  { type: 'unread', messages: 3, requests: 100 },
  { type: 'resync' },
  { type: 'pong', id: 7 },
];

describe('socket frames', () => {
  it('every server frame parses', () => {
    expect(serverFrames).toHaveLength(7);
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
    // The frames of rooms are read with the chats.
    expect(WsServerFrameSchema.safeParse({ type: 'rooms_reset' }).success).toBe(false);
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
    ];
    for (const [name, schema] of shapes) {
      expect(z.globalRegistry.get(schema)?.id, name).toBe(name);
    }
  });
});
