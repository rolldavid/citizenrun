import type { TileLayer } from '@citizenrun/db';

// The build times of one J-tiles.prewarm run, per layer and zoom, for its done line.

/** Nearest-rank p95: the value at rank ceil(0.95 * n) of the sorted values; null for an empty list. */
export function nearestRankP95(values: readonly number[]): number | null {
  if (values.length === 0) {
    return null;
  }
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.ceil(0.95 * sorted.length);
  return sorted[rank - 1] ?? null;
}

export type BuildStats = {
  add(layer: TileLayer, z: number, ms: number): void;
  /** `{ '<layer>': { '<z>': tiles } }`; a layer and zoom with no tile is absent. */
  counts(): Record<string, Record<string, number>>;
  /** `{ '<layer>': { '<z>': p95 rounded to 0.1 ms } }`; a layer and zoom with no tile is absent. */
  p95Ms(): Record<string, Record<string, number>>;
  total(): number;
};

function roundTenth(value: number): number {
  return Math.round(value * 10) / 10;
}

/** An empty BuildStats. */
export function createBuildStats(): BuildStats {
  const times = new Map<TileLayer, Map<number, number[]>>();
  let total = 0;
  const perZoom = (
    pick: (values: readonly number[]) => number | null,
  ): Record<string, Record<string, number>> => {
    const out: Record<string, Record<string, number>> = {};
    for (const [layer, zooms] of times) {
      const entry: Record<string, number> = {};
      for (const [z, values] of [...zooms].sort(([a], [b]) => a - b)) {
        const value = pick(values);
        if (value !== null) {
          entry[String(z)] = value;
        }
      }
      out[layer] = entry;
    }
    return out;
  };
  return {
    add(layer, z, ms) {
      let zooms = times.get(layer);
      if (zooms === undefined) {
        zooms = new Map();
        times.set(layer, zooms);
      }
      const values = zooms.get(z);
      if (values === undefined) {
        zooms.set(z, [ms]);
      } else {
        values.push(ms);
      }
      total += 1;
    },
    counts() {
      return perZoom((values) => values.length);
    },
    p95Ms() {
      return perZoom((values) => {
        const p95 = nearestRankP95(values);
        return p95 === null ? null : roundTenth(p95);
      });
    },
    total() {
      return total;
    },
  };
}
