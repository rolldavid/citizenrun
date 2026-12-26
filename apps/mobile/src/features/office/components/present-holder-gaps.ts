import type { TFunction } from '@citizenrun/shared';

import { trackRecordGaps } from '@/lib/view-models/listed-money';
import type { MaybeTrackRecord } from '@/lib/view-models/listed-money';

/** A holder's answer: the track record, and the cash on hand their row prints as a fact of its own. */
export type HolderFigures = MaybeTrackRecord & { readonly cashOnHandCents?: number | null };

/**
 * The one line under the holders that says whose votes and money are not known (INV-76): of how many
 * where some of them are, plainly where nobody's are, and null where nothing is missing. A half that
 * is not shown is not missing, nor is the money of a holder whose campaign cash is printed. Votes
 * that are on file in part are not complete, which is said after it. Of an office whose government
 * `ended` nothing more is looked for, so nothing is said (D-1111).
 */
export function presentHolderGaps(
  holders: readonly HolderFigures[],
  ended: boolean,
  t: TFunction,
): string | null {
  if (ended) {
    return null;
  }
  const count = holders.filter((holder) => trackRecordGaps(holder).incomplete).length;
  const notComplete =
    count === 0
      ? null
      : count === holders.length
        ? t('office:holder.votesNotComplete')
        : t('office:holder.votesNotCompleteOf', { count });
  const notKnown = notKnownLine(holders, t);
  return notKnown === null || notComplete === null
    ? (notKnown ?? notComplete)
    : t('office:holder.gaps', { notKnown, notComplete });
}

function notKnownLine(holders: readonly HolderFigures[], t: TFunction): string | null {
  const gaps = holders.map((holder) => {
    const { votes, money } = trackRecordGaps(holder);
    return { votes, money: money && (holder.cashOnHandCents ?? null) === null };
  });
  const votes = gaps.filter((gap) => gap.votes).length;
  const money = gaps.filter((gap) => gap.money).length;
  const count = gaps.filter((gap) => gap.votes || gap.money).length;
  if (count === 0) {
    return null;
  }
  if (votes === 0) {
    return count === holders.length
      ? t('office:holder.moneyNotKnown')
      : t('office:holder.moneyNotKnownOf', { count });
  }
  if (money === 0) {
    return count === holders.length
      ? t('office:holder.votesNotKnown')
      : t('office:holder.votesNotKnownOf', { count });
  }
  if (votes !== count || money !== count) {
    // Not the same people for the two: each of them lacks one or the other.
    return t('office:holder.eitherNotKnownOf', { count });
  }
  return count === holders.length
    ? t('office:holder.bothNotKnown')
    : t('office:holder.bothNotKnownOf', { count });
}
