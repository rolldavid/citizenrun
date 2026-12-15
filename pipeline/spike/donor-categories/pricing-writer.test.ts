import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { repoRoot } from '../../lib/paths.ts';
import {
  PricingFileChanged,
  donorVerdict,
  fittingCapUsd,
  writeDonorPricingConstants,
} from './pricing-writer.ts';

const roots: string[] = [];

async function copyRoot(transform: (source: string) => string = (s) => s): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'donor-pricing-'));
  roots.push(root);
  await mkdir(join(root, 'packages', 'ai'), { recursive: true });
  const source = await readFile(join(repoRoot(), 'packages', 'ai', 'pricing.ts'), 'utf8');
  await writeFile(join(root, 'packages', 'ai', 'pricing.ts'), transform(source));
  return root;
}

afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});

/** $2 a month steady, $9 of backfill: inside every limit of the default $10 sub-cap. */
const CHEAP = { steadyMonthMicroUsd: 2_000_000, backfillMicroUsd: 9_000_000 } as const;

describe('the donor verdict', () => {
  it('the verdict is null without a measured run', () => {
    expect(
      donorVerdict({ ...CHEAP, measured: false, handCheck: { errors: 0, checked: 200 } }),
    ).toBeNull();
    expect(donorVerdict({ ...CHEAP, measured: true, handCheck: null })).toBeNull();
  });

  it('false when the hand check exceeds 10%', () => {
    expect(
      donorVerdict({ ...CHEAP, measured: true, handCheck: { errors: 21, checked: 200 } }),
    ).toBe(false);
    expect(
      donorVerdict({ ...CHEAP, measured: true, handCheck: { errors: 20, checked: 200 } }),
    ).toBe(true);
  });

  it('false when the steady month or the backfill does not fit the sub-cap', () => {
    const check = { errors: 0, checked: 200 } as const;
    expect(
      donorVerdict({
        measured: true,
        handCheck: check,
        steadyMonthMicroUsd: 8_000_001,
        backfillMicroUsd: 0,
      }),
    ).toBe(false);
    expect(
      donorVerdict({
        measured: true,
        handCheck: check,
        steadyMonthMicroUsd: 2_000_000,
        backfillMicroUsd: 24_000_001,
      }),
    ).toBe(false);
  });

  it('true when every condition holds', () => {
    expect(donorVerdict({ ...CHEAP, measured: true, handCheck: { errors: 3, checked: 200 } })).toBe(
      true,
    );
    expect(
      donorVerdict({
        measured: true,
        handCheck: { errors: 0, checked: 200 },
        steadyMonthMicroUsd: 8_000_000,
        backfillMicroUsd: 6_000_000,
      }),
    ).toBe(true);
  });

  it('names the smallest whole-dollar sub-cap that would fit', () => {
    expect(fittingCapUsd(8_000_000, 0)).toBe(10);
    expect(fittingCapUsd(2_000_000, 30_000_000)).toBe(12);
    expect(fittingCapUsd(100_000_000, 0)).toBeNull();
    expect(fittingCapUsd(0, 0)).toBe(1);
  });
});

describe('writeDonorPricingConstants', () => {
  it('only the donor constants change', async () => {
    const root = await copyRoot();
    const path = join(root, 'packages', 'ai', 'pricing.ts');
    const before = await readFile(path, 'utf8');
    await writeDonorPricingConstants(root, {
      cache: false,
      inputP95: 3100,
      outputP95: 900,
      aiOn: true,
    });
    const after = await readFile(path, 'utf8');
    const changed = after.split('\n').filter((line, i) => line !== before.split('\n')[i]);
    expect(changed).toEqual([
      'export const DONOR_CACHE: boolean | null = false; // measured by the donor category spike (D-946)',
      'export const EXPECTED_DONOR_INPUT_TOKENS_P95: number | null = 3100; // measured by the donor category spike (D-946)',
      'export const EXPECTED_DONOR_OUTPUT_TOKENS_P95: number | null = 900; // measured by the donor category spike (D-946)',
      'export const DONOR_AI_ON: boolean | null = true; // measured by the donor category spike (D-946)',
    ]);
    expect(after.split('\n')).toHaveLength(before.split('\n').length);
    // Back to null: the file returns to what it was.
    await writeDonorPricingConstants(root, {
      cache: null,
      inputP95: null,
      outputP95: null,
      aiOn: null,
    });
    expect(await readFile(path, 'utf8')).toBe(before);
  });

  it('refuses a changed file and writes nothing', async () => {
    const root = await copyRoot((s) =>
      s.replace('export const DONOR_AI_ON', 'export const DONOR_ON'),
    );
    const path = join(root, 'packages', 'ai', 'pricing.ts');
    const before = await readFile(path, 'utf8');
    await expect(
      writeDonorPricingConstants(root, { cache: true, inputP95: 1, outputP95: 1, aiOn: false }),
    ).rejects.toBeInstanceOf(PricingFileChanged);
    expect(await readFile(path, 'utf8')).toBe(before);
  });

  it('refuses a figure that is not a whole number', async () => {
    const root = await copyRoot();
    await expect(
      writeDonorPricingConstants(root, { cache: true, inputP95: 1.5, outputP95: 1, aiOn: null }),
    ).rejects.toBeInstanceOf(RangeError);
  });
});
