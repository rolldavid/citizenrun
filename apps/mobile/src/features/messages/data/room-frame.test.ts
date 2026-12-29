import { WS_PING_ID_MAX } from '@citizenrun/shared';
import { WS_ROOM_FRAME_TYPES, WsRoomFrameSchema } from '@citizenrun/shared/testing';
import { expect, it } from 'vitest';

import { roomFrameOf } from './room-frame';

const ID = '01890000-0000-7000-8000-000000009901';
const TYPES = [...WS_ROOM_FRAME_TYPES, 'message', 'Room', '', 7, null, undefined];
const IDS = [ID, ID.toUpperCase(), 'none', '', 7, null, undefined];
const COUNTS = [0, 1, 60_000, -1, 1.5, '1', null, undefined, Number.NaN, Infinity];
const SEQS = [0, WS_PING_ID_MAX, WS_PING_ID_MAX + 1, -1, 1.5, '1', undefined];
const RESETS = [true, false, null, undefined, 1];

it('reads every frame about rooms as its schema does', () => {
  const raws: unknown[] = [null, undefined, 'room', 7, [], {}, [{ type: 'rooms_reset' }]];
  for (const type of TYPES) {
    for (const roomId of IDS) {
      for (const seq of SEQS) raws.push({ type, roomId, seq, revision: 4, spreadMs: 250, more: 1 });
      for (const revision of COUNTS) {
        for (const spreadMs of COUNTS) raws.push({ type, roomId, seq: 3, revision, spreadMs });
      }
      for (const reset of RESETS) raws.push({ type, roomId, revision: 4, spreadMs: 0, reset });
      raws.push({ type, roomId, seq: 3, revision: 4, spreadMs: 0 });
    }
  }
  const read = new Set<string>();
  for (const raw of raws) {
    const parsed = WsRoomFrameSchema.safeParse(raw);
    if (parsed.success) read.add(parsed.data.type);
    expect(roomFrameOf(raw), JSON.stringify(raw)).toEqual(parsed.success ? parsed.data : null);
  }
  expect([...read].sort()).toEqual([...WS_ROOM_FRAME_TYPES].sort());
});
