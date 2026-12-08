import { readdir } from 'node:fs/promises';

// The frames of a video the classifier scores (D-279, D-498, TC-20): one every 2 seconds from
// 0 s, ceil(duration / 2) of them; the poster is added by the caller.

const FRAME_FILE = /^frame_\d{3}\.jpg$/;
const FRAME_INTERVAL_MS = 2000; // TC-20

/** ceil(duration / 2 s), at least 1. */
export function frameCount(durationMs: number): number {
  return Math.max(1, Math.ceil(durationMs / FRAME_INTERVAL_MS));
}

/**
 * The first `count` files of `dir` named `frame_NNN.jpg`, in name order. The fps filter can write
 * one frame more, which is never scored. Fewer than `count` throws Error('frames missing').
 */
export async function selectFrames(dir: string, count: number): Promise<string[]> {
  const names = (await readdir(dir)).filter((name) => FRAME_FILE.test(name)).sort();
  if (names.length < count) {
    throw new Error('frames missing');
  }
  return names.slice(0, count);
}
