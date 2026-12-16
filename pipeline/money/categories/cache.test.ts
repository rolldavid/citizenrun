import { DONOR_PROMPT_VERSION } from '@citizenrun/ai';
import { describe, expect, it } from 'vitest';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  CATEGORY_CACHE_KEY,
  CategoryCacheEntrySchema,
  addToCategoryCache,
  categoryInputHash,
  isCachedCode,
  readCategoryCache,
  writeCategoryCache,
} from './cache.ts';
import type { CategoryCacheEntry } from './cache.ts';

function entry(hashSeed: string, code: string): CategoryCacheEntry {
  const grounded = code !== 'none' && code !== 'ungrounded';
  return {
    hash: categoryInputHash('2026-12', DONOR_PROMPT_VERSION, 'employer', hashSeed),
    field: 'employer',
    code,
    quote_start: grounded ? 0 : null,
    quote_end: grounded ? 7 : null,
    model: 'fixture-model',
    scheme_version: '2026-12',
    prompt_version: DONOR_PROMPT_VERSION,
    decided_on: '2026-11-20',
  };
}

describe('categoryInputHash', () => {
  it('changes with the scheme version, the prompt version, the field and the text', () => {
    const base = categoryInputHash(
      '2026-12',
      'donor-category-v1',
      'employer',
      'FIXTURE EMPLOYER 1',
    );
    expect(base).toMatch(/^[0-9a-f]{64}$/);
    expect(
      categoryInputHash('2026-12', 'donor-category-v1', 'employer', 'FIXTURE EMPLOYER 1'),
    ).toBe(base);
    for (const other of [
      categoryInputHash('2027-01', 'donor-category-v1', 'employer', 'FIXTURE EMPLOYER 1'),
      categoryInputHash('2026-12', 'donor-category-v2', 'employer', 'FIXTURE EMPLOYER 1'),
      categoryInputHash('2026-12', 'donor-category-v1', 'occupation', 'FIXTURE EMPLOYER 1'),
      categoryInputHash('2026-12', 'donor-category-v1', 'employer', 'FIXTURE EMPLOYER 2'),
    ]) {
      expect(other).not.toBe(base);
    }
  });
});

describe('the category cache', () => {
  it('an absent cache reads as empty', async () => {
    expect((await readCategoryCache(createMemoryBucket())).size).toBe(0);
  });

  it('round-trips every line in hash order', async () => {
    const bucket = createMemoryBucket();
    const entries = [entry('B', 'naics-622'), entry('A', 'none'), entry('C', 'ungrounded')];
    await writeCategoryCache(bucket, new Map(entries.map((e) => [e.hash, e])));
    const read = await readCategoryCache(bucket);
    expect([...read.values()]).toEqual([...entries].sort((a, b) => (a.hash < b.hash ? -1 : 1)));
    expect(bucket.keys()).toEqual([CATEGORY_CACHE_KEY]);
  });

  it('a line holds no text', () => {
    const line = entry('A', 'naics-622');
    expect(CategoryCacheEntrySchema.safeParse(line).success).toBe(true);
    expect(
      CategoryCacheEntrySchema.safeParse({ ...line, text: 'FIXTURE EMPLOYER 1' }).success,
    ).toBe(false);
  });

  it('refuses a code outside the scheme form and offsets that are not a pair', () => {
    const line = entry('A', 'naics-622');
    expect(CategoryCacheEntrySchema.safeParse({ ...line, code: 'Hospitals' }).success).toBe(false);
    expect(CategoryCacheEntrySchema.safeParse({ ...line, quote_end: null }).success).toBe(false);
    expect(CategoryCacheEntrySchema.safeParse({ ...line, quote_end: 0 }).success).toBe(false);
  });

  it('additions replace the line of the same hash and keep the rest', async () => {
    const bucket = createMemoryBucket();
    const kept = entry('A', 'none');
    const replaced = entry('B', 'ungrounded');
    await writeCategoryCache(bucket, new Map([kept, replaced].map((e) => [e.hash, e])));
    expect(await addToCategoryCache(bucket, [entry('B', 'naics-23')])).toBe(2);
    const read = await readCategoryCache(bucket);
    expect(read.get(kept.hash)).toEqual(kept);
    expect(read.get(replaced.hash)?.code).toBe('naics-23');
    expect(await addToCategoryCache(bucket, [])).toBe(0);
  });

  it('isCachedCode is false for none and ungrounded', () => {
    expect(isCachedCode(entry('A', 'naics-622'))).toBe(true);
    expect(isCachedCode(entry('A', 'none'))).toBe(false);
    expect(isCachedCode(entry('A', 'ungrounded'))).toBe(false);
  });
});
