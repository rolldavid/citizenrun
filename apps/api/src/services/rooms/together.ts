import { RoomBusyError } from './gate.ts';

// Many ask the same of one room at the same moment: a new message makes every open app read at once.
// Whoever asks while a read of the room is going waits for the next one, and that one answers all of
// them. A question is never answered by a read that began before it was asked.

type Waiting<A, R> = { ask: A; resolve: (answer: R) => void; reject: (error: unknown) => void };

export type Together<A, R> = { ask(key: string, ask: A): Promise<R> };

/**
 * `work` answers up to `atOnce` questions of one key, each with an answer or an error of its own.
 * `turn` runs it when it is the key's turn, or rejects with RoomBusyError; then those who wait are
 * refused, as is whoever comes when `waiting` of one key wait.
 */
export function createTogether<A, R>(options: {
  atOnce: number;
  waiting: number;
  turn: (key: string, run: () => Promise<void>) => Promise<void>;
  work: (key: string, asks: readonly A[]) => Promise<readonly (R | Error)[]>;
}): Together<A, R> {
  const { atOnce, waiting, turn, work } = options;
  const lines = new Map<string, Waiting<A, R>[]>();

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
        const taken = line.splice(0, atOnce);
        if (line.length === 0) {
          lines.delete(key);
        } else {
          void serve(key);
        }
        await answer(key, taken);
      });
    } catch (error) {
      const refused = lines.get(key) ?? [];
      lines.delete(key);
      for (const { reject } of refused) {
        reject(error);
      }
    }
  }

  return {
    ask: (key, ask) =>
      new Promise<R>((resolve, reject) => {
        const line = lines.get(key);
        if (line === undefined) {
          lines.set(key, [{ ask, resolve, reject }]);
          void serve(key);
        } else if (line.length < waiting) {
          line.push({ ask, resolve, reject });
        } else {
          reject(new RoomBusyError());
        }
      }),
  };
}
