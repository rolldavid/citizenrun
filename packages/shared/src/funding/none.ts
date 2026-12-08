// L-money-none: the only two places a Funding "none" may print, and when (INV-81).
import type { MoneyCoverage } from '../schemas/funding.ts';

// The topic "none": L-money-topic-line
/** "No committee money" may print: a covered period whose campaign summary shows zero or below. */
export function noCommitteeMoneySafe(p: {
  coverage: MoneyCoverage;
  committeeMoneyCents: number | null;
  lineHeld: boolean;
}): boolean {
  return (
    !p.lineHeld &&
    p.coverage === 'covered' &&
    p.committeeMoneyCents !== null &&
    p.committeeMoneyCents <= 0
  );
}

/** "No independent spending naming {Name} appears ..." may print. */
export function ieNoneSafe(p: {
  coverage: MoneyCoverage;
  spendingThrough: string | null;
  listedSpendingRows: number;
  heldSpendingRows: number;
  lineHeld: boolean;
}): boolean {
  return (
    !p.lineHeld &&
    p.coverage === 'covered' &&
    p.spendingThrough !== null &&
    p.listedSpendingRows === 0 &&
    p.heldSpendingRows === 0
  );
}
