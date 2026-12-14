import { describe, expect, it } from 'vitest';
import { NAMED_RECIPES } from './index.ts';

describe('the named recipes', () => {
  it('have unique ids in order, state codes and hosts', () => {
    const ids = NAMED_RECIPES.map((recipe) => recipe.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect([...ids].sort()).toEqual(ids);
    expect(ids).toEqual([
      'co-tracer-bulk',
      'co-tracer-candidates-export',
      'mt-sos-export',
      'nh-cfs-export',
      'oh-cfs-flag',
      'wa-scheduled-races-export',
      'wa-sos-export',
    ]);
    for (const recipe of NAMED_RECIPES) {
      expect(recipe.id).toMatch(/^[a-z0-9][a-z0-9-]{2,80}$/u);
      expect(recipe.state).toMatch(/^[A-Z]{2}$/u);
      expect(recipe.hosts.length).toBeGreaterThan(0);
    }
  });

  it('send every candidate list to raw/filings and nothing else there', () => {
    const lists = NAMED_RECIPES.filter((recipe) => recipe.sink === 'raw_filings').map(
      (r) => r.sourceId,
    );
    expect(lists.sort()).toEqual([
      'co-tracer-candidates',
      'mt-sos',
      'wa-scheduled-races',
      'wa-sos',
    ]);
  });
});
