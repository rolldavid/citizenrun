import { describe, expect, it } from 'vitest';
import { drawSample, precision, stratumOf, wilson } from './sample.ts';
import type { FrameUnit } from './sample.ts';

function frameUnit(n: number, fields: Partial<FrameUnit> = {}): FrameUnit {
  return {
    key: `census:99${String(n).padStart(4, '0')}`,
    state: 'ZZ',
    kind: 'county',
    population: 5_000,
    areaSqKm: 1_000,
    electorate: 'general',
    placed: n % 2 === 0,
    ...fields,
  };
}

const FRAME: readonly FrameUnit[] = [
  ...Array.from({ length: 20 }, (_, n) => frameUnit(n)),
  ...Array.from({ length: 10 }, (_, n) =>
    frameUnit(100 + n, { population: 900_000, areaSqKm: 500 }),
  ),
  ...Array.from({ length: 6 }, (_, n) =>
    frameUnit(200 + n, { kind: 'special_district', electorate: 'landowner' }),
  ),
  frameUnit(300, { population: null }),
];

describe('drawSample', () => {
  it('cuts strata by size, density and special electorate', () => {
    expect(stratumOf(frameUnit(0))).toBe('ZZ|county|1k-10k|low|general');
    expect(stratumOf(frameUnit(100, { population: 900_000, areaSqKm: 500 }))).toBe(
      'ZZ|county|100k+|high|general',
    );
    expect(stratumOf(frameUnit(200, { kind: 'special_district', electorate: 'landowner' }))).toBe(
      'ZZ|special_district|1k-10k|low|special',
    );
    expect(stratumOf(frameUnit(1, { areaSqKm: null }))).toBe('ZZ|county|1k-10k|unknown|general');
  });

  it('draws placed and absent units independently in each stratum, the same way every time', () => {
    const sample = drawSample(FRAME, { seed: '2026-12', perStratum: 2, regression: [] });
    expect(drawSample(FRAME, { seed: '2026-12', perStratum: 2, regression: [] })).toEqual(sample);
    for (const stratum of sample.strata) {
      const picks = sample.picks.filter((pick) => pick.stratum === stratum.stratum);
      expect(picks.filter((pick) => pick.group === 'placed').length).toBe(
        Math.min(2, stratum.placed),
      );
      expect(picks.filter((pick) => pick.group === 'absent').length).toBe(
        Math.min(2, stratum.absent),
      );
    }
    expect(sample.frame).toBe(FRAME.length);
    expect(sample.strata.map((s) => s.stratum)).toEqual([
      'ZZ|county|100k+|high|general',
      'ZZ|county|1k-10k|low|general',
      'ZZ|county|unknown|unknown|general',
      'ZZ|special_district|1k-10k|low|special',
    ]);
    expect(sample.unmeasured).toEqual([{ stratum: 'ZZ|county|unknown|unknown|general', units: 1 }]);
  });

  it('a new period seed rotates the holdout; the regression set is always in it', () => {
    const regression = ['census:990003', 'census:999999'];
    const december = drawSample(FRAME, { seed: '2026-12', perStratum: 1, regression });
    const january = drawSample(FRAME, { seed: '2027-01', perStratum: 1, regression });
    const keys = (s: typeof december) =>
      s.picks.filter((p) => p.reason === 'random').map((p) => p.key);
    expect(keys(january)).not.toEqual(keys(december));
    for (const sample of [december, january]) {
      expect(sample.picks.filter((p) => p.reason === 'regression').map((p) => p.key)).toEqual([
        'census:990003',
      ]);
      expect(sample.regressionMissing).toEqual(['census:999999']);
    }
  });

  it('exclusions leave the frame and are recorded with their reason', () => {
    const sample = drawSample(FRAME, {
      seed: '2026-12',
      perStratum: 50,
      regression: [],
      exclusions: new Map([['census:990000', 'dissolved before the period']]),
    });
    expect(sample.frame).toBe(FRAME.length - 1);
    expect(sample.picks.some((pick) => pick.key === 'census:990000')).toBe(false);
    expect(sample.exclusions).toEqual([
      { key: 'census:990000', reason: 'dissolved before the period' },
    ]);
  });
});

describe('precision', () => {
  it('gives each verdict a 95% Wilson interval', () => {
    const none = wilson(0, 10);
    expect(none.rate).toBe(0);
    expect(none.low).toBe(0);
    expect(none.high).toBeCloseTo(0.2775, 4);
    const half = wilson(5, 10);
    expect(half.low).toBeCloseTo(0.2366, 4);
    expect(half.high).toBeCloseTo(0.7634, 4);
    expect(wilson(0, 0)).toEqual({ count: 0, n: 0, rate: null, low: null, high: null });
    const result = precision([
      { key: 'a', verdict: 'confirmed' },
      { key: 'b', verdict: 'confirmed' },
      { key: 'c', verdict: 'missed_seat' },
      { key: 'd', verdict: 'wrong_eligibility' },
    ]);
    expect(result.confirmed).toMatchObject({ count: 2, n: 4, rate: 0.5 });
    expect(result.wrong_mapping).toMatchObject({ count: 0, n: 4 });
    expect(result.missed_seat.count).toBe(1);
  });
});
