import { describe, expect, it } from 'vitest';
import { createBuildStats, nearestRankP95 } from './build-stats.ts';

const range = (n: number): number[] => Array.from({ length: n }, (_, index) => index + 1);

describe('tile build statistics', () => {
  it('nearest-rank p95', () => {
    expect(nearestRankP95(range(20))).toBe(19);
    expect(nearestRankP95(range(100))).toBe(95);
    expect(nearestRankP95([7])).toBe(7);
    expect(nearestRankP95([])).toBeNull();
    // The order of the input does not matter.
    expect(nearestRankP95([...range(20)].reverse())).toBe(19);
  });

  it('counts and p95 per layer and zoom', () => {
    const stats = createBuildStats();
    stats.add('offices', 3, 10);
    stats.add('offices', 3, 20);
    stats.add('offices', 3, 30);
    stats.add('mask', 4, 5.04);
    expect(stats.counts()).toEqual({ offices: { '3': 3 }, mask: { '4': 1 } });
    expect(stats.p95Ms()).toEqual({ offices: { '3': 30 }, mask: { '4': 5 } });
    expect(stats.total()).toBe(4);
  });

  it('an empty run has no entry and a total of 0', () => {
    const stats = createBuildStats();
    expect(stats.counts()).toEqual({});
    expect(stats.p95Ms()).toEqual({});
    expect(stats.total()).toBe(0);
  });

  it('rounds the p95 to a tenth of a millisecond', () => {
    const stats = createBuildStats();
    stats.add('districts-state', 5, 1.26);
    stats.add('districts-state', 6, 0.04);
    expect(stats.p95Ms()).toEqual({ 'districts-state': { '5': 1.3, '6': 0 } });
  });
});
