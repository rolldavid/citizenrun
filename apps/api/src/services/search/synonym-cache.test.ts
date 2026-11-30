import type { Db } from '@citizenrun/db';
import { describe, expect, it } from 'vitest';
import { SYNONYM_CACHE_TTL_MS, synonymsFor } from './synonym-cache.ts';
import type { SynonymMap } from './synonym-cache.ts';

// T-search_synonyms: the synonyms are cached for 60 seconds, one cache per owner.

const T0 = new Date('2027-03-05T12:00:00.000Z');
// The fake loader never reads the database.
const NO_DB = {} as Db;

function at(ms: number): Date {
  return new Date(T0.getTime() + ms);
}

function countingLoad(): { load: (db: Db) => Promise<SynonymMap>; calls: () => number } {
  let calls = 0;
  return {
    load: () => {
      calls += 1;
      return Promise.resolve(new Map([['light', [`electric${String(calls)}`]]]));
    },
    calls: () => calls,
  };
}

describe('the synonym cache', () => {
  it('loads once within 60 seconds', async () => {
    const owner = {};
    const { load, calls } = countingLoad();
    const first = await synonymsFor(owner, NO_DB, T0, load);
    const second = await synonymsFor(owner, NO_DB, at(SYNONYM_CACHE_TTL_MS - 1), load);
    expect(calls()).toBe(1);
    expect(second).toBe(first);
  });

  it('reloads at 60 seconds', async () => {
    const owner = {};
    const { load, calls } = countingLoad();
    await synonymsFor(owner, NO_DB, T0, load);
    const reloaded = await synonymsFor(owner, NO_DB, at(SYNONYM_CACHE_TTL_MS), load);
    expect(calls()).toBe(2);
    expect(reloaded.get('light')).toEqual(['electric2']);
  });

  it('reloads when the clock goes back', async () => {
    const owner = {};
    const { load, calls } = countingLoad();
    await synonymsFor(owner, NO_DB, T0, load);
    await synonymsFor(owner, NO_DB, at(-1), load);
    expect(calls()).toBe(2);
  });

  it('one cache per owner', async () => {
    const { load, calls } = countingLoad();
    await synonymsFor({}, NO_DB, T0, load);
    await synonymsFor({}, NO_DB, T0, load);
    expect(calls()).toBe(2);
  });
});
