// L-money-agreement under the spending rule (D-944, D-942 O-O): a filer's itemised spending against
// its own summary figure for the same period. Itemised spending below the summary is the part the
// filer did not itemise, never a conflict; only itemised spending above it by more than 0.1% is.
import type { TotalsAgreement } from './agreement.ts';

function assertWhole(value: number, what: string): void {
  if (!Number.isSafeInteger(value)) {
    throw new RangeError(`${what} must be a safe integer`);
  }
}

/**
 * `no_second_source` when there is no summary figure; `conflict` when
 * `itemisedCents * 1000 > secondSourceCents * 1001`; `agrees` otherwise. Integer arithmetic in
 * bigint, so no amount can overflow it.
 */
export function spendingAgreement(
  itemisedCents: number,
  secondSourceCents: number | null,
): TotalsAgreement {
  assertWhole(itemisedCents, 'itemisedCents');
  if (secondSourceCents === null) {
    return 'no_second_source';
  }
  assertWhole(secondSourceCents, 'secondSourceCents');
  return BigInt(itemisedCents) * 1000n > BigInt(secondSourceCents) * 1001n ? 'conflict' : 'agrees';
}
