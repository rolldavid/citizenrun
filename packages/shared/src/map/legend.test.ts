import { describe, expect, it } from 'vitest';
import {
  MAP_LEGEND,
  TILE_RELEVANCE_WEIGHT,
  legendBucket,
  tileDeadlineBucket,
  tileOpportunity,
  tilePayBand,
} from './legend.ts';

describe('legend', () => {
  it("thresholds are the legend's", () => {
    expect(MAP_LEGEND).toEqual({
      opportunity: [5, 15, 30, 50],
      ease: [20, 40, 60, 80],
      payBandsCents: [1, 1000000, 4000000, 8000000],
      deadlineDays: [60, 30, 14, 7],
    });
    expect(TILE_RELEVANCE_WEIGHT).toBe(0.9);
  });

  it('opportunity buckets at the edges', () => {
    const t = MAP_LEGEND.opportunity;
    expect(legendBucket(4.999, t)).toBe(0);
    expect(legendBucket(5, t)).toBe(1);
    expect(legendBucket(14.999, t)).toBe(1);
    expect(legendBucket(15, t)).toBe(2);
    expect(legendBucket(30, t)).toBe(3);
    expect(legendBucket(49.999, t)).toBe(3);
    expect(legendBucket(50, t)).toBe(4);
    expect(legendBucket(100, t)).toBe(4);
    expect(legendBucket(0, t)).toBe(0);
    expect(legendBucket(null, t)).toBeNull();
  });

  it('ease buckets at the edges', () => {
    const t = MAP_LEGEND.ease;
    expect(legendBucket(19.99, t)).toBe(0);
    expect(legendBucket(20, t)).toBe(1);
    expect(legendBucket(40, t)).toBe(2);
    expect(legendBucket(60, t)).toBe(3);
    expect(legendBucket(80, t)).toBe(4);
    expect(legendBucket(null, t)).toBeNull();
  });

  it('pay bands', () => {
    expect(tilePayBand(0, 'salary')).toBe(0);
    expect(tilePayBand(999_999, 'salary')).toBe(1);
    expect(tilePayBand(1_000_000, 'salary')).toBe(2);
    expect(tilePayBand(3_999_999, 'salary')).toBe(2);
    expect(tilePayBand(4_000_000, 'salary')).toBe(3);
    expect(tilePayBand(7_999_999, 'salary')).toBe(3);
    expect(tilePayBand(8_000_000, 'salary')).toBe(4);
    expect(tilePayBand(null, 'none')).toBe(0);
    expect(tilePayBand(null, 'salary')).toBeNull();
    expect(tilePayBand(null, 'stipend')).toBeNull();
    expect(tilePayBand(null, 'per_meeting')).toBeNull();
    expect(tilePayBand(null, null)).toBeNull();
  });

  it('pay bands with an annual figure ignore the pay kind', () => {
    expect(tilePayBand(0, 'none')).toBe(0);
    expect(tilePayBand(1, null)).toBe(1);
  });

  it('pay bands take other thresholds when given', () => {
    expect(tilePayBand(50, 'salary', [10, 20, 30, 40])).toBe(4);
  });

  it('deadline buckets', () => {
    expect(tileDeadlineBucket(-1)).toBeNull();
    expect(tileDeadlineBucket(0)).toBe(4);
    expect(tileDeadlineBucket(7)).toBe(4);
    expect(tileDeadlineBucket(8)).toBe(3);
    expect(tileDeadlineBucket(14)).toBe(3);
    expect(tileDeadlineBucket(15)).toBe(2);
    expect(tileDeadlineBucket(30)).toBe(2);
    expect(tileDeadlineBucket(31)).toBe(1);
    expect(tileDeadlineBucket(60)).toBe(1);
    expect(tileDeadlineBucket(61)).toBe(0);
    expect(tileDeadlineBucket(null)).toBeNull();
  });

  it('tile opportunity follows L-map-legend', () => {
    // 100 * (0.9 * 3 / 3) * 0.9 = 81, then 81 * 60 / 100 = 48.6.
    const worked = tileOpportunity({ relevance: 3, spt: 0.9, ease: 60 });
    expect(worked).not.toBeNull();
    expect(Math.abs((worked ?? Number.NaN) - 48.6)).toBeLessThan(1e-9);
    expect(legendBucket(worked, MAP_LEGEND.opportunity)).toBe(3);
    // 100 * (0.9 * 1 / 3) * 0.9 = 27, then 27 * 60 / 100 = 16.2.
    const oneThird = tileOpportunity({ relevance: 1, spt: 0.9, ease: 60 });
    expect(Math.abs((oneThird ?? Number.NaN) - 16.2)).toBeLessThan(1e-9);
    // 100 * 0.9 * 2 = 180 caps at 100 before the ease factor: 100 * 50 / 100 = 50.
    const capped = tileOpportunity({ relevance: 3, spt: 2, ease: 50 });
    expect(Math.abs((capped ?? Number.NaN) - 50)).toBeLessThan(1e-9);
    expect(tileOpportunity({ relevance: 3, spt: null, ease: 60 })).toBeNull();
    expect(tileOpportunity({ relevance: 3, spt: 0.9, ease: null })).toBeNull();
  });
});
