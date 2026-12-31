import { RoomBusyError } from './gate.ts';

// Many ask the same of one room at the same moment: a new message makes every open app read at once.
// Whoever asks while a read of the room is going waits for the next one, and that one answers all of
// them. A question is never answered by a read that began before it was asked.

type Waiting<A, R> = {
  ask: A;
  resolve: (answer: R) => void;
  reject: (error: unknown) => void;
  timer: ReturnType<typeof setTimeout> | null;
};

export type Together<A, R> = { ask(key: string, ask: A): Promise<R> };

/**
 * `work` answers up to `atOnce` questions of one key, each with an answer or an error of its own.
 * `turn` runs it when it is the key's turn, or rejects with RoomBusyError; then those who wait are
 * refused, as is whoever comes when `waiting` of one key, or `waitingInAll` of all keys, wait. With
 * `waitMs` nobody waits longer than that for the work to begin.
 */
export function createTogether<A, R>(options: {
  atOnce: number;
  waiting: number;
  waitingInAll?: number;
  waitMs?: number;
  turn: (key: string, run: () => Promise<void>) => Promise<void>;
  work: (key: string, asks: readonly A[]) => Promise<readonly (R | Error)[]>;
}): Together<A, R> {
  const { atOnce, waiting, waitingInAll = Infinity, waitMs, turn, work } = options;
  const lines = new Map<string, Waiting<A, R>[]>();
  let inLine = 0;

  /** The first `count` of a line, who wait no more. */
  function take(line: Waiting<A, R>[], count: number): Waiting<A, R>[] {
    const taken = line.splice(0, count);
    inLine -= taken.length;
    for (const { timer } of taken) {
      if (timer !== null) {
        clearTimeout(timer);
      }
    }
    return taken;
  }

  async function answer(key: string, taken: readonly Waiting<A, R>[]): Promise<void> {
    try {
      const answers = await work(
        key,
        taken.map(({ ask }) => ask),
      );
      for (const [index, one] of taken.entries()) {
        const found = answers[index];
        if (found === undefined || found instanceof Error) {
          one.reject(found ?? new Error('A question of a room was left without an answer.'));
        } else {
          one.resolve(found);
        }
      }
    } catch (error) {
      for (const { reject } of taken) {
        reject(error);
      }
    }
  }

  async function serve(key: string): Promise<void> {
    try {
      await turn(key, async () => {
        const line = lines.get(key) ?? [];
        const taken = take(line, atOnce);
        if (line.length === 0) {
          lines.delete(key);
        } else {
          void serve(key);
        }
        if (taken.length > 0) {
          await answer(key, taken);
        }
      });
    } catch (error) {
      const refused = lines.get(key) ?? [];
      lines.delete(key);
      for (const { reject } of take(refused, refused.length)) {
        reject(error);
      }
    }
  }

  return {
    ask: (key, ask) =>
      new Promise<R>((resolve, reject) => {
        const known = lines.get(key);
        const line = known ?? [];
        if (inLine >= waitingInAll || (known !== undefined && line.length >= waiting)) {
          reject(new RoomBusyError());
          return;
        }
        const one: Waiting<A, R> = { ask, resolve, reject, timer: null };
        line.push(one);
        inLine += 1;
        if (waitMs !== undefined) {
          one.timer = setTimeout(() => {
            line.splice(line.indexOf(one), 1);
            inLine -= 1;
            reject(new RoomBusyError());
          }, waitMs);
        }
        if (known === undefined) {
          lines.set(key, line);
          void serve(key);
        }
      }),
  };
}
