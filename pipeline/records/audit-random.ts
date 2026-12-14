// The one random source of the audit draws (PIPE-records-audit). A draw never reads a random
// source of its own: the command builds this from a seed it writes into the run's `run.json`, so
// any draw can be repeated exactly.
import { createHash } from 'node:crypto';

/** The first four bytes of SHA-256(seed), read as an unsigned big-endian integer. */
function seedWord(seed: string): number {
  return createHash('sha256').update(seed, 'utf8').digest().readUInt32BE(0);
}

/** mulberry32 seeded with the first four bytes of SHA-256(seed) read as an unsigned big-endian integer; values in [0, 1). */
export function drawRandom(seed: string): () => number {
  let state = seedWord(seed);
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
