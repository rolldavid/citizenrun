import { describe, expect, it } from 'vitest';
import { SPIKE_SEED, SPIKE_SEEDS, byKey, mulberry32, seededShuffle } from './random.ts';

describe('the seeded draws', () => {
  it('mulberry32 is deterministic and in [0, 1)', () => {
    const a = mulberry32(SPIKE_SEED);
    const b = mulberry32(SPIKE_SEED);
    const seen = new Set<number>();
    for (let i = 0; i < 10_000; i += 1) {
      const x = a();
      expect(x).toBe(b());
      expect(x >= 0 && x < 1).toBe(true);
      seen.add(x);
    }
    expect(seen.size).toBeGreaterThan(9_990);
    // The standard generator: the first value of seed 1.
    expect(mulberry32(1)()).toBeCloseTo(0.6270739405881613, 15);
    expect(mulberry32(SPIKE_SEED)()).not.toBe(mulberry32(SPIKE_SEED + 1)());
  });

  it('seededShuffle is a permutation and the same for the same seed and input in any order', () => {
    const population = Array.from({ length: 300 }, (_, i) => `congress:119:hr:${String(i + 1)}`);
    const reversed = [...population].reverse();
    const one = seededShuffle([...population].sort(byKey), SPIKE_SEED);
    const two = seededShuffle([...reversed].sort(byKey), SPIKE_SEED);
    expect(one).toEqual(two);
    expect([...one].sort(byKey)).toEqual([...population].sort(byKey));
    expect(one).not.toEqual([...population].sort(byKey));
    expect(seededShuffle(population, SPIKE_SEED + 1)).not.toEqual(
      seededShuffle(population, SPIKE_SEED),
    );
    // The input is not changed.
    expect(reversed[0]).toBe('congress:119:hr:300');
  });

  it('every draw has its own seed counted from 20261115', () => {
    expect(SPIKE_SEED).toBe(20261115);
    expect(SPIKE_SEEDS).toMatchObject({
      congress: 20261115,
      washington: 20261116,
      halves: 20261117,
      tokenTexts: 20261118,
    });
    expect(SPIKE_SEEDS.labelWorksheet(1)).toBe(20261126);
    expect(SPIKE_SEEDS.lineWorksheet(2)).toBe(20261137);
  });
});
