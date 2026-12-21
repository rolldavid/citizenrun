import { describe, expect, it } from 'vitest';
import { fileGroups } from './parallel-files.ts';

describe('independent extraction files', () => {
  it('bounds work, serializes repeated texts and consumes results in input order', async () => {
    const active = new Set<string>();
    let peak = 0;
    const seen: string[] = [];
    for await (const { row, result } of fileGroups(
      ['a', 'b', 'c', 'b', 'd', 'e', 'f'],
      (id) => id,
      async (id) => {
        expect(active.has(id)).toBe(false);
        active.add(id);
        peak = Math.max(peak, active.size);
        if (id === 'a' || id === 'c') await Promise.resolve();
        await Promise.resolve();
        active.delete(id);
        return id.toUpperCase();
      },
      3,
    )) {
      expect(result).toBe(row.toUpperCase());
      seen.push(row);
    }
    expect(peak).toBe(3);
    expect(seen.join('')).toBe('abcbdef');
  });
  it('drains pending writes on a failure without starting another group', async () => {
    const done: string[] = [];
    const run = async () => {
      for await (const { result } of fileGroups(
        ['ok', 'error', 'late', 'next'],
        (id) => id,
        async (id) => {
          if (id === 'error') throw Error('write failed');
          await Promise.resolve();
          await Promise.resolve();
          done.push(id);
          return id;
        },
        3,
      ))
        done.push('settle ' + result);
    };
    await expect(run()).rejects.toThrow('write failed');
    expect(done).toEqual(['ok', 'late']);
  });
});
