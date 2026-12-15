// Samples for checking the reconciliation by hand. Placed and absent units are drawn
// independently within each stratum (state, kind, size, density, electorate), so recall of missed
// seats is measured on units the templates never placed, not only on existing offices. The draw is
// a seeded hash order: one seed per period gives a rotating holdout, and the permanent regression
// keys are always included. Reviewed verdicts give precision with a 95% Wilson interval.
import { createHash } from 'node:crypto';
import type { Electorate } from './schema.ts';
import { densityBand, sizeBand } from './strata.ts';
import type { DensityBand, SizeBand } from './strata.ts';

export type FrameUnit = {
  readonly key: string;
  readonly state: string;
  readonly kind: string;
  readonly population: number | null;
  readonly areaSqKm: number | null;
  readonly electorate: Electorate;
  /** True when the expansion gives the unit offices of its own (not a placeholder). */
  readonly placed: boolean;
};

export type SampleOptions = {
  /** The period's seed, as `2026-12`; a new seed rotates the holdout. */
  readonly seed: string;
  /** Units drawn from each group (placed, absent) of each stratum. */
  readonly perStratum: number;
  /** Keys always in the sample: the permanent regression set of hard cases. */
  readonly regression: readonly string[];
  /** Keys left out of the frame, with the reason each is left out. */
  readonly exclusions?: ReadonlyMap<string, string>;
};

export type SampleGroup = 'placed' | 'absent';

export type SamplePick = {
  readonly key: string;
  readonly stratum: string;
  readonly group: SampleGroup;
  readonly reason: 'random' | 'regression';
};

export type StratumCount = {
  readonly stratum: string;
  readonly placed: number;
  readonly absent: number;
  readonly sampled: number;
};

export type Sample = {
  readonly seed: string;
  readonly frame: number;
  readonly picks: readonly SamplePick[];
  readonly strata: readonly StratumCount[];
  readonly exclusions: readonly { readonly key: string; readonly reason: string }[];
  /** Regression keys the frame does not hold. */
  readonly regressionMissing: readonly string[];
  /** Strata a band of which is not known: drawn, but not measured on that dimension. */
  readonly unmeasured: readonly { readonly stratum: string; readonly units: number }[];
};

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

export function stratumOf(unit: FrameUnit): string {
  const size: SizeBand = sizeBand(unit.population);
  const density: DensityBand = densityBand(unit.population, unit.areaSqKm);
  const electorate = unit.electorate === 'general' ? 'general' : 'special';
  return [unit.state, unit.kind, size, density, electorate].join('|');
}

function rank(seed: string, key: string): string {
  return createHash('sha256').update(`${seed}\u0000${key}`).digest('hex');
}

/** The stratified sample of `frame` under `options`; the same frame and seed give the same sample. */
export function drawSample(frame: readonly FrameUnit[], options: SampleOptions): Sample {
  const excluded = options.exclusions ?? new Map<string, string>();
  const kept = frame.filter((unit) => !excluded.has(unit.key));
  const strata = new Map<string, { placed: FrameUnit[]; absent: FrameUnit[] }>();
  for (const unit of kept) {
    const id = stratumOf(unit);
    const cell = strata.get(id) ?? { placed: [], absent: [] };
    (unit.placed ? cell.placed : cell.absent).push(unit);
    strata.set(id, cell);
  }
  const regression = new Set(options.regression);
  const picks: SamplePick[] = [];
  const counts: StratumCount[] = [];
  for (const [stratum, cell] of [...strata.entries()].sort(([a], [b]) => byteOrder(a, b))) {
    let sampled = 0;
    for (const group of ['placed', 'absent'] as const) {
      const members = cell[group];
      const ordered = [...members].sort((a, b) =>
        byteOrder(rank(options.seed, a.key), rank(options.seed, b.key)),
      );
      const random = ordered
        .filter((unit) => !regression.has(unit.key))
        .slice(0, options.perStratum);
      for (const unit of members.filter((item) => regression.has(item.key))) {
        picks.push({ key: unit.key, stratum, group, reason: 'regression' });
        sampled += 1;
      }
      for (const unit of random) {
        picks.push({ key: unit.key, stratum, group, reason: 'random' });
        sampled += 1;
      }
    }
    counts.push({ stratum, placed: cell.placed.length, absent: cell.absent.length, sampled });
  }
  const inFrame = new Set(kept.map((unit) => unit.key));
  return {
    seed: options.seed,
    frame: kept.length,
    picks: picks.sort((a, b) => byteOrder(a.stratum, b.stratum) || byteOrder(a.key, b.key)),
    strata: counts,
    exclusions: [...excluded.entries()]
      .map(([key, reason]) => ({ key, reason }))
      .sort((a, b) => byteOrder(a.key, b.key)),
    regressionMissing: [...regression].filter((key) => !inFrame.has(key)).sort(byteOrder),
    unmeasured: counts
      .filter((count) => count.stratum.split('|').includes('unknown'))
      .map((count) => ({ stratum: count.stratum, units: count.placed + count.absent })),
  };
}

export type ReviewVerdict = 'confirmed' | 'wrong_mapping' | 'missed_seat' | 'wrong_eligibility';

export type Proportion = {
  readonly count: number;
  readonly n: number;
  /** null when n is 0. */
  readonly rate: number | null;
  readonly low: number | null;
  readonly high: number | null;
};

const Z95 = 1.959964;

/** The 95% Wilson score interval of `count` in `n`. */
export function wilson(count: number, n: number): Proportion {
  if (n === 0) {
    return { count, n, rate: null, low: null, high: null };
  }
  const p = count / n;
  const z2 = Z95 * Z95;
  const centre = (p + z2 / (2 * n)) / (1 + z2 / n);
  const half = (Z95 * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / (1 + z2 / n);
  return { count, n, rate: p, low: Math.max(0, centre - half), high: Math.min(1, centre + half) };
}

/** Each verdict's share of the reviewed sample. */
export function precision(
  reviews: readonly { readonly key: string; readonly verdict: ReviewVerdict }[],
): Readonly<Record<ReviewVerdict, Proportion>> {
  const n = reviews.length;
  const count = (verdict: ReviewVerdict) =>
    reviews.filter((review) => review.verdict === verdict).length;
  return {
    confirmed: wilson(count('confirmed'), n),
    wrong_mapping: wilson(count('wrong_mapping'), n),
    missed_seat: wilson(count('missed_seat'), n),
    wrong_eligibility: wilson(count('wrong_eligibility'), n),
  };
}
