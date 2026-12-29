import type { Db } from '@citizenrun/db';
import { ROOM_WATCH, createLogger } from '@citizenrun/shared';
import type { WsAnyServerFrame } from '@citizenrun/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { groupMemberIds, stillWatching, watchableRevision } from '../services/rooms/watch.ts';
import { createRoomWatch } from './room-watch.ts';
import type { RoomWatch, Watcher } from './room-watch.ts';

// The notices of rooms against sockets that only remember what they were sent, on fake timers.

vi.mock('../services/rooms/watch.ts', () => ({
  groupMemberIds: vi.fn(),
  stillWatching: vi.fn(),
  watchableRevision: vi.fn(),
}));

const revisionOf = vi.mocked(watchableRevision);
const membersOf = vi.mocked(groupMemberIds);
const still = vi.mocked(stillWatching);

const ROOM = '0195a7e0-0000-7000-8000-0000000000d1';
const OTHER = '0195a7e0-0000-7000-8000-0000000000d2';
const LEAST = ROOM_WATCH.spread.leastMs;

type Socket = Watcher & { got: WsAnyServerFrame[] };

let sockets: Socket[];
let lines: string[];
let rooms: RoomWatch<Socket>;

function socket(userId: string): Socket {
  const made: Socket = { userId, knowsRooms: false, roomId: null, seq: -1, got: [] };
  sockets.push(made);
  return made;
}

const settle = () => vi.advanceTimersByTimeAsync(0);

/** A socket that watches the room, with the first answer read. */
async function watching(userId: string, roomId = ROOM): Promise<Socket> {
  const made = socket(userId);
  rooms.watch(made, roomId, 1);
  await settle();
  expect(made.roomId).toBe(roomId);
  made.got = [];
  return made;
}

const change = (revision: number, more: { group?: boolean; reset?: boolean } = {}) => {
  rooms.changed(ROOM, { revision, group: false, reset: false, ...more });
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.resetAllMocks();
  sockets = [];
  lines = [];
  revisionOf.mockResolvedValue(5);
  membersOf.mockResolvedValue([]);
  still.mockImplementation((_db, { userIds }) => Promise.resolve(new Set(userIds)));
  rooms = createRoomWatch<Socket>({
    db: {} as Db,
    logger: createLogger({ service: 'api', level: 'debug', sink: (line) => lines.push(line) }),
    now: () => new Date(),
    send: (watcher, frame) => watcher.got.push(frame),
    socketsOf: (userId) => sockets.filter((one) => one.userId === userId),
  });
});

afterEach(() => {
  rooms.stop();
  vi.useRealTimers();
});

describe('createRoomWatch', () => {
  it('answers a member with the revision, and everybody else with a refusal', async () => {
    const ann = socket('ann');
    rooms.watch(ann, ROOM, 7);
    await settle();
    expect(ann.got).toEqual([
      { type: 'watching', roomId: ROOM, seq: 7, revision: 5, spreadMs: LEAST },
    ]);
    revisionOf.mockResolvedValue(null);
    const ben = socket('ben');
    rooms.watch(ben, ROOM, 1);
    await settle();
    expect(ben.got).toEqual([{ type: 'watch_refused', seq: 1 }]);
    change(6);
    await vi.advanceTimersByTimeAsync(LEAST);
    expect(ben.got).toHaveLength(1);
  });

  it('makes one notice of many changes, with the newest revision and nothing else', async () => {
    const ann = await watching('ann');
    const elsewhere = await watching('ben', OTHER);
    change(6);
    change(9);
    change(8, { reset: true });
    await vi.advanceTimersByTimeAsync(LEAST - 1);
    expect(ann.got).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(ann.got).toEqual([
      { type: 'room', roomId: ROOM, revision: 9, spreadMs: LEAST, reset: true },
    ]);
    change(10);
    await vi.advanceTimersByTimeAsync(LEAST);
    expect(ann.got.at(-1)).toEqual({ type: 'room', roomId: ROOM, revision: 10, spreadMs: LEAST });
    expect(elsewhere.got).toEqual([]);
  });

  it('moves notices apart as the number of all readers grows', async () => {
    const ann = await watching('ann');
    for (let n = 0; n < 99; n += 1) {
      await watching(`reader-${String(n)}`, n < 30 ? ROOM : OTHER);
    }
    change(6);
    const spread = 100 * ROOM_WATCH.spread.perWatcherMs;
    await vi.advanceTimersByTimeAsync(spread - 1);
    expect(ann.got).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(ann.got).toEqual([{ type: 'room', roomId: ROOM, revision: 6, spreadMs: spread }]);
  });

  it('never lets more than 200 a second ask, also with thousands of open apps', async () => {
    const ann = await watching('ann');
    for (let n = 0; n < 2_999; n += 1) {
      await watching(`reader-${String(n)}`, n < 30 ? ROOM : OTHER);
    }
    change(6);
    await vi.advanceTimersByTimeAsync(14_999);
    expect(ann.got).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(ann.got).toEqual([{ type: 'room', roomId: ROOM, revision: 6, spreadMs: 15_000 }]);
  });

  it('tells a room with few open apps at once, however many the others have', async () => {
    const ann = await watching('ann');
    for (let n = 1; n < ROOM_WATCH.smallRoom; n += 1) {
      await watching(`friend-${String(n)}`);
    }
    for (let n = 0; n < 1_000; n += 1) {
      await watching(`reader-${String(n)}`, OTHER);
    }
    change(6);
    await vi.advanceTimersByTimeAsync(LEAST);
    expect(ann.got).toEqual([{ type: 'room', roomId: ROOM, revision: 6, spreadMs: LEAST }]);
    // One more, and it is told with the others.
    await watching('one-more');
    change(7);
    await vi.advanceTimersByTimeAsync(LEAST);
    expect(ann.got).toHaveLength(1);
  });

  it('tells who was answered at once, in that room alone', async () => {
    const ann = await watching('ann');
    const elsewhere = socket('ann');
    const others: Socket[] = [];
    for (let n = 0; n < 100; n += 1) {
      others.push(await watching(`reader-${String(n)}`));
    }
    change(6);
    rooms.answered('ann', ROOM, 6);
    expect(ann.got).toEqual([{ type: 'room', roomId: ROOM, revision: 6, spreadMs: 0 }]);
    expect(elsewhere.got).toEqual([]);
    expect(others.flatMap(({ got }) => got)).toEqual([]);
  });

  it('answers only the newest room of a socket', async () => {
    const ann = socket('ann');
    rooms.watch(ann, ROOM, 1);
    rooms.watch(ann, OTHER, 2);
    await settle();
    expect(ann.got.map((frame) => ('seq' in frame ? frame.seq : null))).toEqual([2]);
    rooms.watch(ann, null, 3);
    await settle();
    expect(ann.roomId).toBeNull();
  });

  it('looks up two memberships at a time', async () => {
    let running = 0;
    let most = 0;
    revisionOf.mockImplementation(async () => {
      running += 1;
      most = Math.max(most, running);
      await new Promise((resolve) => {
        setTimeout(resolve, 10);
      });
      running -= 1;
      return 1;
    });
    const many = Array.from({ length: 7 }, (_, n) => socket(`reader-${String(n)}`));
    for (const one of many) {
      rooms.watch(one, ROOM, 1);
    }
    await vi.advanceTimersByTimeAsync(100);
    expect(most).toBe(ROOM_WATCH.checksAtOnce);
    expect(many.every((one) => one.roomId === ROOM)).toBe(true);
  });

  it('loses nothing that happens while a membership is looked up', async () => {
    const answers: Array<(revision: number) => void> = [];
    revisionOf.mockImplementation(
      () =>
        new Promise((resolve) => {
          answers.push(resolve);
        }),
    );
    const [ann, ben] = [socket('ann'), socket('ben')];
    rooms.watch(ann, ROOM, 1);
    rooms.watch(ben, ROOM, 1);
    change(9);
    rooms.out('ben', ROOM);
    for (const answer of answers) {
      answer(5);
    }
    await settle();
    expect(ann.got).toEqual([expect.objectContaining({ type: 'watching', revision: 9 })]);
    // Taken out meanwhile: the membership that was read is over.
    expect(ben.got).toEqual([
      { type: 'room_out', roomId: ROOM },
      { type: 'watch_refused', seq: 1 },
    ]);
    expect(ben.roomId).toBeNull();
  });

  it('tells members of a group elsewhere in the app once a second, of a discussion never', async () => {
    const reader = await watching('ann');
    const elsewhere = await watching('ben', OTHER);
    const older = socket('cal');
    membersOf.mockResolvedValue(['ann', 'ben', 'cal']);
    change(6);
    await vi.advanceTimersByTimeAsync(ROOM_WATCH.groupMs);
    expect(membersOf).not.toHaveBeenCalled();
    reader.got = [];
    change(7, { group: true });
    change(8, { group: true });
    await vi.advanceTimersByTimeAsync(ROOM_WATCH.groupMs);
    expect(reader.got).toHaveLength(1);
    expect(elsewhere.got).toEqual([{ type: 'room', roomId: ROOM, revision: 8, spreadMs: LEAST }]);
    // An app from before rooms gets no frame it does not know.
    expect(older.got).toEqual([]);
    expect(membersOf).toHaveBeenCalledTimes(1);
  });

  it('ends the watch of a person who is out, of everybody when it is shut, and of who is found gone', async () => {
    const [ann, ben, cal] = [await watching('ann'), await watching('ben'), await watching('cal')];
    rooms.out('ann', ROOM);
    expect(ann.got).toEqual([{ type: 'room_out', roomId: ROOM }]);
    still.mockResolvedValue(new Set(['cal']));
    await rooms.recheck();
    expect(ben.got).toEqual([{ type: 'room_out', roomId: ROOM }]);
    expect(cal.got).toEqual([]);
    rooms.shut(ROOM);
    await settle();
    expect(cal.got).toEqual([{ type: 'room_out', roomId: ROOM }]);
    change(6);
    await vi.advanceTimersByTimeAsync(ROOM_WATCH.spread.mostMs);
    expect([ann, ben, cal].map((one) => one.got.length)).toEqual([1, 1, 1]);
  });

  it('keeps everybody when the look fails, and logs neither a room nor a person', async () => {
    const ann = await watching('0195a7e0-0000-7000-8000-00000000000a');
    still.mockRejectedValue(new Error('no connection'));
    await rooms.recheck();
    expect(ann.roomId).toBe(ROOM);
    revisionOf.mockRejectedValue(new Error('no connection'));
    const ben = socket('ben');
    rooms.watch(ben, ROOM, 1);
    await settle();
    expect(ben.got).toEqual([{ type: 'watch_refused', seq: 1 }]);
    expect(lines).toHaveLength(2);
    expect(lines.join('')).not.toContain(ROOM);
    expect(lines.join('')).not.toContain(ann.userId);
  });

  it('forgets a socket that closed', async () => {
    const ann = await watching('ann');
    rooms.drop(ann);
    change(6);
    await vi.advanceTimersByTimeAsync(ROOM_WATCH.spread.mostMs);
    expect(ann.got).toEqual([]);
  });
});
