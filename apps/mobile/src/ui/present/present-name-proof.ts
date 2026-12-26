import type { TFunction } from '@citizenrun/shared';

import type { HeldName } from '@/lib/view-models/depth.types';
import type { FieldProofProps } from '@/ui/components/field-proof-sheet';

import { presentFieldProof } from './present-field-proof';
import type { FieldProofBind } from './present-field-proof';
import { sourceLine } from './present-sources';
import { proofDayWords } from './proof-day';
import type { ProofCtx } from './proof-day';

/** Whether a holder's name was worked out from who won, so no page names them as the holder. */
export function isFromResult(name: HeldName): boolean {
  return name.derivedFrom?.kind === 'result';
}

/**
 * The line under a holder (D-1140): the source of the name and the day, or that the name is from the
 * election result. Null where no proof of it is sent.
 */
export function presentNameLine(name: HeldName, t: TFunction, ctx: ProofCtx): string | null {
  if (name.meta === null) {
    return null;
  }
  return isFromResult(name)
    ? t('common:source.lineResult', { day: proofDayWords(name.meta, t, ctx) })
    : sourceLine(name.meta, t, ctx);
}

/**
 * The footing of a holder's name (D-1140). Its source says that it names the holder, or, for a name
 * worked out from a result, the winner. That another source differs is said, and never whom it names.
 */
export function presentNameProof(
  label: string,
  value: string,
  name: HeldName,
  t: TFunction,
  ctx: ProofCtx,
  bind: FieldProofBind,
): FieldProofProps {
  const proof = presentFieldProof(label, value, name, t, ctx, bind);
  let said: string | null = null;
  if (isFromResult(name)) {
    said = t('common:proof.holderWon');
  } else if (name.derivedFrom === null) {
    said = t('common:proof.holderNamed');
  }
  return {
    ...proof,
    sources: proof.sources.map((source) => ({ ...source, value: said })),
    disputed: name.disputed ? t('common:proof.holderDisputed') : null,
  };
}

/** A part of a footing that stands under somebody's name: how it was worked out goes with its source. */
export function besideName(part: FieldProofProps, t: TFunction): FieldProofProps {
  const { derived } = part;
  const [own, ...others] = part.sources;
  if (derived === null || own === undefined) {
    return part;
  }
  const value =
    own.value === null ? derived : t('common:proof.workedOut', { said: own.value, derived });
  return { ...part, derived: null, sources: [{ ...own, value }, ...others] };
}
