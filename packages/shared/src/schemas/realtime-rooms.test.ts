import { describe, expect, it } from 'vitest';
import {
  WsAnyServerFrameSchema,
  WsClientFrameSchema,
  WsRoomFrameSchema,
  WsWatchSchema,
} from './realtime-rooms.ts';

const C = '01890a5d-ac96-774b-bcce-b302099a8058';

const roomFrames = [
  { type: 'watching', roomId: C, seq: 3, revision: 12, spreadMs: 250 },
  { type: 'watch_refused', seq: 3 },
  { type: 'room', roomId: C, revision: 13, spreadMs: 250 },
  { type: 'room', roomId: C, revision: 13, spreadMs: 250, reset: true },
  { type: 'room_out', roomId: C },
  { type: 'rooms_reset' },
];

describe('the frames of rooms', () => {
  it('every frame about a room parses', () => {
    expect(roomFrames).toHaveLength(6);
    for (const frame of roomFrames) {
      expect(WsRoomFrameSchema.parse(frame), frame.type).toEqual(frame);
      expect(WsAnyServerFrameSchema.parse(frame), frame.type).toEqual(frame);
    }
    expect(WsAnyServerFrameSchema.parse({ type: 'pong', id: 7 })).toEqual({ type: 'pong', id: 7 });
    expect(WsAnyServerFrameSchema.safeParse({ type: 'typing', roomId: C }).success).toBe(false);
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

  it('the schemas carry their ids', () => {
    expect(WsRoomFrameSchema.meta()?.id).toBe('WsRoomFrame');
    expect(WsWatchSchema.meta()?.id).toBe('WsWatch');
    expect(WsClientFrameSchema.meta()?.id).toBe('WsClientFrame');
  });
});
