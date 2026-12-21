import { describe, expect, it } from 'vitest';
import { assetPresence } from './asset-presence.ts';
const sample = Array.from({ length: 19 }, (_, i) => ({
  kind: i % 2 === 0 ? ('form' as const) : ('photo' as const),
  sha256: i.toString(16).padStart(64, '0'),
}));
describe('bundle media metadata reads', () => {
  it('bounds the parallel requests, preserving original order and keys despite reordered responses', async () => {
    let busy = 0,
      peak = 0;
    const probes: string[] = [];
    const results = [];
    for await (const item of assetPresence(sample, {
      async exists(key) {
        probes.push(key);
        busy++;
        peak = Math.max(busy, peak);
        if (key.endsWith('.pdf')) await Promise.resolve();
        await Promise.resolve();
        busy--;
        return key.endsWith('.jpg');
      },
    }))
      results.push(item);
    expect(probes).toHaveLength(19);
    expect(busy).toBe(0);
    expect(peak).toBe(6);
    expect(results).toEqual(
      sample.map((asset) => ({
        asset,
        present: asset.kind === 'photo',
        mediaKey:
          asset.kind === 'photo'
            ? 'civic/photos/' + asset.sha256 + '.jpg'
            : 'civic/forms/' + asset.sha256 + '.pdf',
      })),
    );
  });
  it('drains pending reads and stops subsequent batches on a storage error', async () => {
    let issued = 0,
      finished = 0;
    const failure = new Error('store unavailable');
    async function run() {
      const statuses = [];
      for await (const item of assetPresence(sample, {
        async exists() {
          issued++;
          if (issued === 1) throw failure;
          await Promise.resolve();
          await Promise.resolve();
          finished++;
          return true;
        },
      }))
        statuses.push(item);
      return statuses;
    }
    await expect(run()).rejects.toBe(failure);
    expect(issued).toBe(6);
    expect(finished).toBe(5);
  });
});
