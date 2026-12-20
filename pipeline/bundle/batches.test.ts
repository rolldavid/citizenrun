import { describe, expect, it } from 'vitest';
import { readInBatches } from './batches.ts';

describe('bundle read concurrency', () => {
  it.each([
    ['state', 3],
    ['queue', 12],
  ] as const)('bounds concurrent %s reads and preserves order', async (workload, width) => {
    let pending = 0;
    let max = 0;
    const items = Array.from({ length: 51 }, (_, i) => i);
    const values = await readInBatches(
      items,
      async (item) => {
        pending++;
        max = Math.max(max, pending);
        for (let i = 0; i < 3 - (item % 3); i++) await Promise.resolve();
        pending--;
        return item;
      },
      workload,
    );
    expect(values).toEqual(items);
    expect(max).toBe(width);
  });

  it('aborts on a failed read before opening another batch', async () => {
    const started: number[] = [];
    await expect(
      readInBatches([0, 1, 2, 3], async (item) => {
        await Promise.resolve();
        started.push(item);
        if (item === 1) throw Error('unreadable');
        return item;
      }),
    ).rejects.toThrow('unreadable');
    expect(started).toEqual([0, 1, 2]);
  });
});
