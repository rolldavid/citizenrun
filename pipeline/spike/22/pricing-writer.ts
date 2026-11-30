// Writes spike 22's measured label constants into `packages/ai/pricing.ts` (PIPE-spike-labels "What
// the measurements set"; the PIPE-ai-calibration writer pattern). It replaces exactly three lines
// and nothing else; a file whose lines changed is refused.
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { PricingFileChanged } from '../../extract/calibrate.ts';

export { PricingFileChanged };

const PRICING_FILE = ['packages', 'ai', 'pricing.ts'] as const;

const LINES = {
  cache:
    /^export const LABEL_CACHE: boolean \| null = (?:null|true|false); \/\/ measured by spike 22 \(D-100\).*$/gm,
  input:
    /^export const EXPECTED_LABEL_INPUT_TOKENS_P95: number \| null = (?:null|\d+); \/\/ measured by spike 22 \(D-100\)$/gm,
  output:
    /^export const EXPECTED_LABEL_OUTPUT_TOKENS_P95: number \| null = (?:null|\d+); \/\/ measured by spike 22 \(D-100\)$/gm,
} as const;

function replaceOnce(source: string, pattern: RegExp, constant: string, line: string): string {
  const found = source.match(pattern) ?? [];
  if (found.length !== 1) throw new PricingFileChanged(constant);
  return source.replace(pattern, () => line);
}

/** The hit rate in percent with one decimal, from basis points: 6123 → `61.2`. */
export function percentOf(bp: number): string {
  return (Math.floor(bp / 10) / 10).toFixed(1);
}

/** Writes LABEL_CACHE with the measured rate and the two label P95 constants. */
export async function writeLabelPricingConstants(
  repoRoot: string,
  values: {
    readonly labelCache: boolean;
    readonly hitRateBp: number;
    readonly inputP95: number;
    readonly outputP95: number;
  },
): Promise<void> {
  for (const value of [values.hitRateBp, values.inputP95, values.outputP95]) {
    if (!Number.isSafeInteger(value) || value < 0) {
      throw new RangeError('a measured figure is a non-negative integer');
    }
  }
  const path = join(repoRoot, ...PRICING_FILE);
  let source = await readFile(path, 'utf8');
  source = replaceOnce(
    source,
    LINES.cache,
    'LABEL_CACHE',
    `export const LABEL_CACHE: boolean | null = ${String(values.labelCache)}; // measured by spike 22 (D-100): hit rate ${percentOf(values.hitRateBp)}%`,
  );
  source = replaceOnce(
    source,
    LINES.input,
    'EXPECTED_LABEL_INPUT_TOKENS_P95',
    `export const EXPECTED_LABEL_INPUT_TOKENS_P95: number | null = ${String(values.inputP95)}; // measured by spike 22 (D-100)`,
  );
  source = replaceOnce(
    source,
    LINES.output,
    'EXPECTED_LABEL_OUTPUT_TOKENS_P95',
    `export const EXPECTED_LABEL_OUTPUT_TOKENS_P95: number | null = ${String(values.outputP95)}; // measured by spike 22 (D-100)`,
  );
  await writeFile(path, source);
}
