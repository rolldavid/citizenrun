// The donor category spike's verdict and its constants in `packages/ai/pricing.ts` (D-946; the
// PIPE-spike-labels writer pattern). It replaces exactly the four donor lines and nothing else; a file whose
// lines changed is refused.
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { PricingFileChanged } from '../../extract/calibrate.ts';

export { PricingFileChanged };

const PRICING_FILE = ['packages', 'ai', 'pricing.ts'] as const;
const NOTE = '// measured by the donor category spike (D-946)';

/** The default `donors` sub-cap in US dollars (AI_DONORS_BUDGET_USD) and its schema's maximum. */
export const DEFAULT_DONORS_CAP_USD = 10;
export const DONORS_BUDGET_MAX_USD = 50;
/** The hand check passes at this error rate or lower, in basis points (10%). */
export const MAX_ERROR_BP = 1_000;
/** The steady month may cost at most this share of the sub-cap, in basis points (80%). */
export const STEADY_SHARE_BP = 8_000;
/** The backfill drains within this many months at the sub-cap. */
export const BACKFILL_MONTHS = 3;

const LINES = {
  cache:
    /^export const DONOR_CACHE: boolean \| null = (?:null|true|false); \/\/ measured by the donor category spike \(D-946\)$/gm,
  input:
    /^export const EXPECTED_DONOR_INPUT_TOKENS_P95: number \| null = (?:null|\d+); \/\/ measured by the donor category spike \(D-946\)$/gm,
  output:
    /^export const EXPECTED_DONOR_OUTPUT_TOKENS_P95: number \| null = (?:null|\d+); \/\/ measured by the donor category spike \(D-946\)$/gm,
  on: /^export const DONOR_AI_ON: boolean \| null = (?:null|true|false); \/\/ measured by the donor category spike \(D-946\)$/gm,
} as const;

export type VerdictInput = {
  /** True only when the cost came from a run with the key, never from an estimate. */
  readonly measured: boolean;
  /** The hand check of the model's answers; null until it is done. */
  readonly handCheck: { readonly errors: number; readonly checked: number } | null;
  readonly steadyMonthMicroUsd: number;
  readonly backfillMicroUsd: number;
  readonly capUsd?: number;
};

/**
 * DONOR_AI_ON: true only when the cost was measured with the key, the hand check's error rate is
 * at most 10%, the steady month costs at most 80% of the sub-cap and the backfill drains within
 * three months at the sub-cap; false when measured and any condition fails; null when not
 * measured or not yet checked by hand.
 */
export function donorVerdict(input: VerdictInput): boolean | null {
  if (!input.measured || input.handCheck === null || input.handCheck.checked <= 0) return null;
  const cap = (input.capUsd ?? DEFAULT_DONORS_CAP_USD) * 1_000_000;
  const { errors, checked } = input.handCheck;
  const accurate = errors * 10_000 <= MAX_ERROR_BP * checked;
  const steady = input.steadyMonthMicroUsd * 10_000 <= STEADY_SHARE_BP * cap;
  const drains =
    input.steadyMonthMicroUsd < cap &&
    input.backfillMicroUsd <= BACKFILL_MONTHS * (cap - input.steadyMonthMicroUsd);
  return accurate && steady && drains;
}

/**
 * The smallest whole-dollar sub-cap under which the steady month is at most 80% of it and the
 * backfill drains in three months; null when that is above DONORS_BUDGET_MAX_USD.
 */
export function fittingCapUsd(
  steadyMonthMicroUsd: number,
  backfillMicroUsd: number,
): number | null {
  const bySteady = (steadyMonthMicroUsd * 10_000) / STEADY_SHARE_BP;
  const byBackfill = steadyMonthMicroUsd + backfillMicroUsd / BACKFILL_MONTHS;
  const usd = Math.max(1, Math.ceil(Math.max(bySteady, byBackfill) / 1_000_000));
  return usd <= DONORS_BUDGET_MAX_USD ? usd : null;
}

function replaceOnce(source: string, pattern: RegExp, constant: string, line: string): string {
  const found = source.match(pattern) ?? [];
  if (found.length !== 1) throw new PricingFileChanged(constant);
  return source.replace(pattern, () => line);
}

function figure(value: number | null): string {
  if (value === null) return 'null';
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError('a measured figure is a non-negative integer');
  }
  return String(value);
}

export type DonorConstants = {
  readonly cache: boolean | null;
  readonly inputP95: number | null;
  readonly outputP95: number | null;
  readonly aiOn: boolean | null;
};

/** Writes the four donor constants; every other line of the file is left as it was. */
export async function writeDonorPricingConstants(
  repoRoot: string,
  values: DonorConstants,
): Promise<void> {
  const input = figure(values.inputP95);
  const output = figure(values.outputP95);
  const path = join(repoRoot, ...PRICING_FILE);
  let source = await readFile(path, 'utf8');
  source = replaceOnce(
    source,
    LINES.cache,
    'DONOR_CACHE',
    `export const DONOR_CACHE: boolean | null = ${String(values.cache)}; ${NOTE}`,
  );
  source = replaceOnce(
    source,
    LINES.input,
    'EXPECTED_DONOR_INPUT_TOKENS_P95',
    `export const EXPECTED_DONOR_INPUT_TOKENS_P95: number | null = ${input}; ${NOTE}`,
  );
  source = replaceOnce(
    source,
    LINES.output,
    'EXPECTED_DONOR_OUTPUT_TOKENS_P95',
    `export const EXPECTED_DONOR_OUTPUT_TOKENS_P95: number | null = ${output}; ${NOTE}`,
  );
  source = replaceOnce(
    source,
    LINES.on,
    'DONOR_AI_ON',
    `export const DONOR_AI_ON: boolean | null = ${String(values.aiOn)}; ${NOTE}`,
  );
  await writeFile(path, source);
}
