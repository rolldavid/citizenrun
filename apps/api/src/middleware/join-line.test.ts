import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RoomBusyError } from '../services/rooms/gate.ts';
import { createLine } from './join-line.ts';

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('a line for the checks of a press', () => {
  it('lets in so many at once, and the others in their order', async () => {
    const line = createLine({ slots: 2, waiting: 10, waitMs: 1_000 });
    const came: number[] = [];
    const leave: (() => void)[] = [];
    for (let n = 0; n < 4; n += 1) {
      void line.enter().then((out) => {
        came.push(n);
        leave.push(out);
      });
    }
    await vi.advanceTimersByTimeAsync(0);
    expect(came).toEqual([0, 1]);
    // Whoever leaves twice gives back one place.
    leave[0]?.();
    leave[0]?.();
    await vi.advanceTimersByTimeAsync(0);
    expect(came).toEqual([0, 1, 2]);
  });

  it('refuses whoever finds it full or has waited too long, and loses no place by it', async () => {
    const line = createLine({ slots: 1, waiting: 1, waitMs: 1_000 });
    const leave = await line.enter();
    const waiting = expect(line.enter()).rejects.toThrow(RoomBusyError);
    await expect(line.enter()).rejects.toThrow(RoomBusyError);
    await vi.advanceTimersByTimeAsync(1_000);
    await waiting;
    leave();
    await expect(line.enter()).resolves.toBeTypeOf('function');
  });
});
