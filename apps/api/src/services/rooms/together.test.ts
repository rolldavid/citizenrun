import { describe, expect, it, vi } from 'vitest';
import { RoomBusyError } from './gate.ts';
import { createTogether } from './together.ts';

/** Work that is let go one round at a time, with the questions each round answered. */
function rounds(options: { atOnce?: number; waiting?: number } = {}) {
  const asked: string[][] = [];
  const open: (() => void)[] = [];
  let line = Promise.resolve();
  const together = createTogether<string, string>({
    atOnce: options.atOnce ?? 10,
    waiting: options.waiting ?? 10,
    turn: (_key, run) => {
      line = line.then(run);
      return line;
    },
    work: async (key, asks) => {
      asked.push([...asks]);
      await new Promise<void>((resolve) => {
        open.push(resolve);
      });
      return asks.map((ask) => (ask === 'bad' ? new Error('fixture') : `${key}:${ask}`));
    },
  });
  const settle = () =>
    new Promise((resolve) => {
      setImmediate(resolve);
    });
  return {
    asked,
    ask: (ask: string) => together.ask('room', ask),
    settle,
    next: async () => {
      open.shift()?.();
      await settle();
    },
  };
}

describe('what many ask of one room at a time', () => {
  it('is answered by one read, and who comes while it goes by the next one', async () => {
    const { asked, ask, settle, next } = rounds();
    const first = ask('a');
    await settle();
    const later = [ask('b'), ask('c'), ask('d')];
    await settle();
    expect(asked).toEqual([['a']]);
    await next();
    expect(await first).toBe('room:a');
    expect(asked).toEqual([['a'], ['b', 'c', 'd']]);
    await next();
    expect(await Promise.all(later)).toEqual(['room:b', 'room:c', 'room:d']);
  });

  it('has an answer or an error for each', async () => {
    const { ask, settle, next } = rounds();
    const first = ask('a');
    const bad = expect(ask('bad')).rejects.toThrow('fixture');
    const last = ask('c');
    await settle();
    await next();
    await bad;
    expect(await Promise.all([first, last])).toEqual(['room:a', 'room:c']);
  });

  it('takes no more at once than it may, and leaves nobody behind', async () => {
    const { asked, ask, settle, next } = rounds({ atOnce: 2 });
    const all = Promise.all(['a', 'b', 'c', 'd', 'e'].map(ask));
    await settle();
    await next();
    await next();
    await next();
    expect(asked).toEqual([['a', 'b'], ['c', 'd'], ['e']]);
    expect(await all).toHaveLength(5);
  });

  it('refuses who finds the line full, and all of the line when its turn does not come', async () => {
    const { ask, settle, next } = rounds({ waiting: 1 });
    const first = ask('a');
    await settle();
    const second = ask('b');
    await expect(ask('c')).rejects.toThrow(RoomBusyError);
    await next();
    await next();
    expect(await Promise.all([first, second])).toEqual(['room:a', 'room:b']);

    const closed = createTogether<string, string>({
      atOnce: 10,
      waiting: 10,
      turn: () => Promise.reject(new RoomBusyError()),
      work: () => Promise.resolve([]),
    });
    const refused = await Promise.allSettled([closed.ask('room', 'a'), closed.ask('room', 'b')]);
    expect(refused.map(({ status }) => status)).toEqual(['rejected', 'rejected']);
  });

  it('refuses who has waited too long, and who finds too many in all lines together', async () => {
    vi.useFakeTimers();
    try {
      let open: () => void = () => undefined;
      const held = new Promise<void>((resolve) => {
        open = resolve;
      });
      const answered: string[][] = [];
      const together = createTogether<string, string>({
        atOnce: 10,
        waiting: 10,
        waitingInAll: 2,
        waitMs: 1_000,
        turn: async (_key, run) => {
          await held;
          await run();
        },
        work: (_key, asks) => {
          answered.push([...asks]);
          return Promise.resolve(asks);
        },
      });
      const early = expect(together.ask('one', 'early')).rejects.toThrow(RoomBusyError);
      await vi.advanceTimersByTimeAsync(600);
      const late = together.ask('two', 'late');
      await expect(together.ask('three', 'much')).rejects.toThrow(RoomBusyError);
      await vi.advanceTimersByTimeAsync(400);
      await early;
      // The place of the one who went is free again.
      const next = together.ask('one', 'next');
      open();
      await vi.advanceTimersByTimeAsync(0);
      expect(await Promise.all([late, next])).toEqual(['late', 'next']);
      expect(answered.flat().sort()).toEqual(['late', 'next']);
      // A line that everybody has left is a line for the next one.
      expect(await together.ask('one', 'again')).toBe('again');
    } finally {
      vi.useRealTimers();
    }
  });
});
