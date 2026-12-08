import type { OwnerSaveEntry } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { bucketKeys } from '../lib/bucket.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { FIXTURE_NOW, fixtureContext } from './__fixtures__/zz-fixtures.ts';
import { buildOwnerSavesIndex, readOwnerSavesIndex, writeOwnerSavesIndex } from './index-file.ts';

function entry(folder: string, hex: string): OwnerSaveEntry {
  const sha256 = hex.repeat(64);
  return {
    version: 1,
    save_id: `f-${sha256.slice(0, 24)}`,
    folder,
    name: `${hex}.pdf`,
    sha256,
    bytes: 10,
    content_type: 'application/pdf',
    saved_at: '2026-12-06T12:00:00.000Z',
    via: 'folder',
    item_id: null,
    seeded: null,
    seed_error: null,
  };
}

describe('the owner-saves index', () => {
  it('counts the saves the previous index lacked and orders its lists', () => {
    const first = buildOwnerSavesIndex({
      now: new Date('2026-12-06T10:43:00.000Z'),
      previous: null,
      saves: [entry('tn', 'b'), entry('ca', 'a')],
      unmatched: [
        { folder: 'tx', name: 'z.csv', bytes: 3 },
        { folder: 'co', name: 'a.pdf', bytes: 4 },
      ],
    });
    expect(first.previous_generated_at).toBeNull();
    expect(first.new_since_previous).toBe(2);
    expect(first.saves.map((save) => save.folder)).toEqual(['ca', 'tn']);
    expect(first.unmatched_local.map((file) => file.folder)).toEqual(['co', 'tx']);
    const second = buildOwnerSavesIndex({
      now: FIXTURE_NOW,
      previous: first,
      saves: [entry('tn', 'b'), entry('ca', 'a'), entry('oh', 'c')],
      unmatched: [],
    });
    expect(second.previous_generated_at).toBe('2026-12-06T10:43:00.000Z');
    expect(second.generated_at).toBe(FIXTURE_NOW.toISOString());
    expect(second.new_since_previous).toBe(1);
  });

  it('is written to its key and read back; a broken one reads as absent', async () => {
    const bucket = createMemoryBucket();
    const ctx = fixtureContext(bucket);
    expect(await readOwnerSavesIndex(ctx)).toBeNull();
    const index = buildOwnerSavesIndex({
      now: FIXTURE_NOW,
      previous: null,
      saves: [entry('tn', 'a')],
      unmatched: [],
    });
    await writeOwnerSavesIndex(ctx, index);
    expect(bucket.keys()).toEqual([bucketKeys.ownerSavesIndex()]);
    expect(await readOwnerSavesIndex(ctx)).toEqual(index);
    await bucket.putBytes(
      bucketKeys.ownerSavesIndex(),
      new TextEncoder().encode('{"version":2}'),
      'application/json',
    );
    expect(await readOwnerSavesIndex(ctx)).toBeNull();
  });
});
