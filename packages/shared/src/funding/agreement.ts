// L-money-agreement (D-944): whether the sum of a state person cycle's itemised receipts agrees
// with the agency's own report summaries for the same reports. A conflict is shown, never resolved.

/** L-money-agreement: the totals check of a state person cycle. */
export type TotalsAgreement = 'agrees' | 'conflict' | 'no_second_source';

/** The totals-check values, in the order the row schema and the API list them. */
export const TOTALS_AGREEMENTS: readonly TotalsAgreement[] = [
  'agrees',
  'conflict',
  'no_second_source',
];

function assertWhole(value: number, what: string): void {
  if (!Number.isSafeInteger(value)) {
    throw new RangeError(`${what} must be a safe integer`);
  }
}

/**
 * L-money-agreement: `no_second_source` when either figure is null; `agrees` when
 * `abs(rowsCents - secondSourceCents) * 1000 <= max(secondSourceCents, 0)` or both are 0
 * (money_gate_03's 0.1% rule); `conflict` otherwise. Integer arithmetic only: the product is taken
 * in bigint so no amount can overflow it.
 */
export function moneyAgreement(
  rowsCents: number | null,
  secondSourceCents: number | null,
): TotalsAgreement {
  if (rowsCents === null || secondSourceCents === null) {
    return 'no_second_source';
  }
  assertWhole(rowsCents, 'rowsCents');
  assertWhole(secondSourceCents, 'secondSourceCents');
  if (rowsCents === 0 && secondSourceCents === 0) {
    return 'agrees';
  }
  const diff = BigInt(rowsCents) - BigInt(secondSourceCents);
  const gap = (diff < 0n ? -diff : diff) * 1000n;
  const bound = secondSourceCents > 0 ? BigInt(secondSourceCents) : 0n;
  return gap <= bound ? 'agrees' : 'conflict';
}
