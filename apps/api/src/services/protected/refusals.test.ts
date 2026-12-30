import { describe, expect, it } from 'vitest';
import { createUnitDeps } from '../../testing/unit-deps.ts';
import { writeProtected } from './refusals.ts';

/** The error of a statement as the query builder hands it on. */
const failed = (code: string) => new Error('Failed query', { cause: { code } });

/** A database whose transactions end with these errors, one after the other, and then well. */
function depsWith(errors: readonly Error[]) {
  const left = [...errors];
  let tries = 0;
  const db = {
    transaction: async (run: (tx: unknown) => Promise<unknown>) => {
      tries += 1;
      const answer = await run({});
      const error = left.shift();
      if (error !== undefined) {
        throw error;
      }
      return answer;
    },
  };
  const deps = { ...createUnitDeps(), db: db as never };
  return { deps, tries: () => tries };
}

describe('a write into a protected chat', () => {
  it('is tried once more when the server ended it to let another one go on', async () => {
    const { deps, tries } = depsWith([failed('40P01')]);
    expect(await writeProtected(deps, () => Promise.resolve('stored'))).toBe('stored');
    expect(tries()).toBe(2);
  });

  it('is not tried for ever, and not at all after any other error', async () => {
    const twice = depsWith([failed('40P01'), failed('40P01'), failed('40P01')]);
    await expect(writeProtected(twice.deps, () => Promise.resolve())).rejects.toThrow('Failed');
    expect(twice.tries()).toBe(2);
    const other = depsWith([failed('23505')]);
    await expect(writeProtected(other.deps, () => Promise.resolve())).rejects.toThrow('Failed');
    expect(other.tries()).toBe(1);
  });
});
