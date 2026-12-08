import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { frameCount, selectFrames } from './frames.ts';

// TC-20: one frame every 2 seconds from 0 s, ceil(duration / 2) of them.

let dir = '';

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'frames-test-'));
  // Written out of order, beside files that are not frames.
  for (const name of [
    'frame_004.jpg',
    'frame_001.jpg',
    'frame_006.jpg',
    'frame_002.jpg',
    'frame_005.jpg',
    'frame_003.jpg',
    'poster_src.jpg',
    'frame_7.jpg',
    'frame_008.png',
    '720.mp4',
  ]) {
    await writeFile(join(dir, name), 'x');
  }
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('video frames', () => {
  it('frame counts', () => {
    expect(frameCount(10_000)).toBe(5);
    expect(frameCount(59_999)).toBe(30);
    expect(frameCount(60_000)).toBe(30);
    expect(frameCount(60_001)).toBe(31);
    expect(frameCount(300)).toBe(1);
    expect(frameCount(0)).toBe(1);
  });

  it('selectFrames keeps the first count in order', async () => {
    expect(await selectFrames(dir, 5)).toEqual([
      'frame_001.jpg',
      'frame_002.jpg',
      'frame_003.jpg',
      'frame_004.jpg',
      'frame_005.jpg',
    ]);
    expect(await selectFrames(dir, 6)).toHaveLength(6);
    await expect(selectFrames(dir, 7)).rejects.toThrow('frames missing');
  });
});
