// The spike's seeded draws (PC12B-11). Every population is sorted by its key before it is
// shuffled, so the order in which files or rows were read never changes a draw.

export const SPIKE_SEED = 20261115; // D-100

/** The seeds of the spike's draws, each counted from SPIKE_SEED (PC12B-11). */
export const SPIKE_SEEDS = Object.freeze({
  congress: SPIKE_SEED,
  washington: SPIKE_SEED + 1,
  halves: SPIKE_SEED + 2,
  tokenTexts: SPIKE_SEED + 3,
  labelWorksheet: (draw: number): number => SPIKE_SEED + 10 + draw,
  lineWorksheet: (draw: number): number => SPIKE_SEED + 20 + draw,
});

/** The standard 32-bit mulberry32 generator: numbers in [0, 1). */
export function mulberry32(seed: number): () => number {
  let a = seed | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Fisher-Yates from the last index down, j = floor(rand() × (i + 1)); the input is not changed. */
export function seededShuffle<T>(items: readonly T[], seed: number): T[] {
  const out = [...items];
  const rand = mulberry32(seed);
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rand() * (i + 1));
    const held = out[i] as T;
    out[i] = out[j] as T;
    out[j] = held;
  }
  return out;
}

/** Code-unit order of two strings. */
export function byKey(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
