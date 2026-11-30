import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { repoRoot } from '../../lib/paths.ts';
import { PricingFileChanged, percentOf, writeLabelPricingConstants } from './pricing-writer.ts';

const roots: string[] = [];

/** A temporary repository root holding a copy of the real pricing file. */
async function copyRoot(transform: (source: string) => string = (s) => s): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'spike-pricing-'));
  roots.push(root);
  await mkdir(join(root, 'packages', 'ai'), { recursive: true });
  const source = await readFile(join(repoRoot(), 'packages', 'ai', 'pricing.ts'), 'utf8');
  await writeFile(join(root, 'packages', 'ai', 'pricing.ts'), transform(source));
  return root;
}

afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});

const VALUES = { labelCache: true, hitRateBp: 6123, inputP95: 7400, outputP95: 820 } as const;

describe('writeLabelPricingConstants', () => {
  it('replaces exactly the three lines', async () => {
    const root = await copyRoot();
    const before = await readFile(join(root, 'packages', 'ai', 'pricing.ts'), 'utf8');
    await writeLabelPricingConstants(root, VALUES);
    const after = await readFile(join(root, 'packages', 'ai', 'pricing.ts'), 'utf8');
    const changed = after.split('\n').filter((line, i) => line !== before.split('\n')[i]);
    expect(changed).toEqual([
      'export const LABEL_CACHE: boolean | null = true; // measured by spike 22 (D-100): hit rate 61.2%',
      'export const EXPECTED_LABEL_INPUT_TOKENS_P95: number | null = 7400; // measured by spike 22 (D-100)',
      'export const EXPECTED_LABEL_OUTPUT_TOKENS_P95: number | null = 820; // measured by spike 22 (D-100)',
    ]);
    expect(after.split('\n')).toHaveLength(before.split('\n').length);
    // A second run over the written file replaces the same lines again.
    await writeLabelPricingConstants(root, { ...VALUES, labelCache: false, hitRateBp: 4000 });
    expect(await readFile(join(root, 'packages', 'ai', 'pricing.ts'), 'utf8')).toContain(
      'export const LABEL_CACHE: boolean | null = false; // measured by spike 22 (D-100): hit rate 40.0%',
    );
  });

  it('refuses a changed file and writes nothing', async () => {
    const root = await copyRoot((s) =>
      s.replace(
        'export const EXPECTED_LABEL_INPUT_TOKENS_P95',
        'export const EXPECTED_LABEL_INPUT_P95',
      ),
    );
    const path = join(root, 'packages', 'ai', 'pricing.ts');
    const before = await readFile(path, 'utf8');
    await expect(writeLabelPricingConstants(root, VALUES)).rejects.toBeInstanceOf(
      PricingFileChanged,
    );
    expect(await readFile(path, 'utf8')).toBe(before);
    const twice = await copyRoot(
      (s) =>
        `${s}\nexport const LABEL_CACHE: boolean | null = null; // measured by spike 22 (D-100)\n`,
    );
    await expect(writeLabelPricingConstants(twice, VALUES)).rejects.toBeInstanceOf(
      PricingFileChanged,
    );
  });

  it('refuses a figure that is not a whole number', async () => {
    const root = await copyRoot();
    await expect(
      writeLabelPricingConstants(root, { ...VALUES, inputP95: 1.5 }),
    ).rejects.toBeInstanceOf(RangeError);
  });

  it('writes the rate with one decimal', () => {
    expect(percentOf(6123)).toBe('61.2');
    expect(percentOf(5300)).toBe('53.0');
    expect(percentOf(10_000)).toBe('100.0');
  });
});
