import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RoomBusyError, createRoomGate, createRoomLines } from './gate.ts';
import type { RoomLane } from './gate.ts';

type Held = { release: () => void; done: Promise<string> };

// Work that goes on until it is told to end, with the order in which it started.
function holder(gate: ReturnType<typeof createRoomGate>, started: string[]) {
  return (key: string, name = key, lane: RoomLane = 'other'): Held => {
    let release: () => void = () => undefined;
    const until = new Promise<void>((resolve) => {
      release = resolve;
    });
    const done = gate.run(lane, key, async () => {
      started.push(name);
      await until;
      return name;
    });
    return {
      release: () => {
        release();
      },
      done,
    };
  };
}

/** A gate whose lanes are all alike. */
function gateOf(lane: { slots: number; waiting: number; waitingPerKey: number; waitMs: number }) {
  return createRoomGate({
    slots: lane.slots,
    lanes: { send: lane, read: lane, join: lane, other: lane },
  });
}

const settle = async (): Promise<void> => {
  await vi.advanceTimersByTimeAsync(0);
};

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('the lines of the rooms', () => {
  it('are one for a room, by its id or its record, once a join has told which it is', () => {
    const lines = createRoomLines(2);
    const record = { kind: 'person', id: 'aa' } as const;
    expect(lines.ofRecord(record)).toBe('person:aa');
    lines.learn(record, 'R1');
    expect(lines.ofRecord({ kind: 'person', id: 'AA' })).toBe(lines.ofRoom('r1'));
    // The oldest are forgotten, which costs a second line and nothing else.
    lines.learn({ kind: 'office', id: 'b' }, 'r2');
    lines.learn({ kind: 'office', id: 'c' }, 'r3');
    expect(lines.ofRecord(record)).toBe('person:aa');
    expect(lines.ofRecord({ kind: 'office', id: 'c' })).toBe(lines.ofRoom('r3'));
  });
});

describe('the gate of the rooms', () => {
  it('runs one key at a time and passes others by', async () => {
    const started: string[] = [];
    const hold = holder(
      gateOf({ slots: 2, waiting: 10, waitingPerKey: 10, waitMs: 1000 }),
      started,
    );
    const first = hold('a', 'a1');
    const second = hold('a', 'a2');
    const other = hold('b');
    await settle();
    expect(started).toEqual(['a1', 'b']);

    first.release();
    await settle();
    expect(started).toEqual(['a1', 'b', 'a2']);
    second.release();
    other.release();
    expect(await Promise.all([first.done, second.done, other.done])).toEqual(['a1', 'a2', 'b']);
  });

  it('uses no more slots than it has', async () => {
    const started: string[] = [];
    const hold = holder(
      gateOf({ slots: 2, waiting: 10, waitingPerKey: 10, waitMs: 1000 }),
      started,
    );
    const held = [hold('a'), hold('b'), hold('c')];
    await settle();
    expect(started).toEqual(['a', 'b']);
    held[1]?.release();
    await settle();
    expect(started).toEqual(['a', 'b', 'c']);
    held.forEach(({ release }) => {
      release();
    });
    await Promise.all(held.map(({ done }) => done));
  });

  it('refuses who waited too long and who finds the line full, and lets the rest go on', async () => {
    const started: string[] = [];
    const hold = holder(gateOf({ slots: 1, waiting: 1, waitingPerKey: 1, waitMs: 1000 }), started);
    const first = hold('a', 'a1');
    const late = hold('a', 'a2');
    const lateRefused = expect(late.done).rejects.toThrow(RoomBusyError);
    await expect(hold('b').done).rejects.toThrow(RoomBusyError);
    await vi.advanceTimersByTimeAsync(1000);
    await lateRefused;

    const third = hold('a', 'a3');
    first.release();
    await settle();
    expect(started).toEqual(['a1', 'a3']);
    third.release();
    expect(await third.done).toBe('a3');
  });

  it('is free again after work that failed', async () => {
    const gate = gateOf({ slots: 1, waiting: 1, waitingPerKey: 1, waitMs: 1000 });
    await expect(
      gate.run('other', 'a', () => Promise.reject(new Error('fixture failure'))),
    ).rejects.toThrow('fixture failure');
    expect(await gate.run('other', 'a', () => Promise.resolve('next'))).toBe('next');
  });

  it('a crowded room leaves the free slots and places in line to the others', async () => {
    const started: string[] = [];
    const hold = holder(createRoomGate(), started);
    const crowd = Array.from({ length: 51 }, () => hold('busy'));
    await expect(hold('busy').done).rejects.toThrow(RoomBusyError);
    const others = [hold('a')];
    await settle();
    expect(started).toEqual(['busy', 'a']);
    // No slot is free now, and there is still a place in line.
    const next = hold('b');
    others[0]?.release();
    await settle();
    expect(started.at(-1)).toBe('b');
    for (const { release } of [...crowd, ...others, next]) {
      release();
    }
    await vi.advanceTimersByTimeAsync(0);
    await Promise.all([...crowd, ...others, next].map(({ done }) => done));
  });

  it('keeps a slot for who writes, however many read and join', async () => {
    const started: string[] = [];
    const hold = holder(createRoomGate(), started);
    const held = ['a', 'b', 'c', 'd'].flatMap((key) => [
      hold(key, `read ${key}`, 'read'),
      hold(key, `other ${key}`, 'other'),
    ]);
    await settle();
    expect(started).toEqual(['read a', 'other a', 'read b', 'other b']);
    // At once, and also in a room that somebody reads and joins.
    const sent = hold('a', 'send a', 'send');
    await settle();
    expect(started.at(-1)).toBe('send a');
    // The five that rooms may hold are taken: the next one waits for one of them.
    const second = hold('b', 'send b', 'send');
    await settle();
    expect(started.at(-1)).toBe('send a');
    sent.release();
    await settle();
    expect(started.at(-1)).toBe('send b');
    second.release();
    held.forEach(({ release }) => {
      release();
    });
    await Promise.all([sent, second, ...held].map(({ done }) => done));
  });

  it('keeps a slot for somebody who writes, whatever else goes on', async () => {
    const started: string[] = [];
    const hold = holder(createRoomGate(), started);
    const held = [
      hold('r1', 'r1', 'read'),
      hold('r2', 'r2', 'read'),
      hold('j1', 'j1', 'join'),
      hold('o1', 'o1', 'other'),
      hold('o2', 'o2', 'other'),
    ];
    await settle();
    expect(started).toEqual(['r1', 'r2', 'j1', 'o1']);
    const written = hold('s1', 's1', 'send');
    await settle();
    expect(started.at(-1)).toBe('s1');
    for (const { release } of [...held, written]) {
      release();
    }
    await Promise.all([...held, written].map(({ done }) => done));
  });
});
