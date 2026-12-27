import { formatPartDay, lastDayOf } from '@citizenrun/shared';
import type { TFunction } from '@citizenrun/shared';

import type { HeldName } from '@/lib/view-models/depth.types';
import type { FieldProofProps } from '@/ui/components/field-proof-sheet';

import { presentFieldProof } from './present-field-proof';
import type { FieldProofBind } from './present-field-proof';
import { sourceLine } from './present-sources';
import { checkedToday, currentDay, dayOfCheck, proofDate, proofDayWords } from './proof-day';
import type { ProofCtx } from './proof-day';

/** Whether a holder's name was worked out from who won, so no page names them as the holder. */
export function isFromResult(name: HeldName): boolean {
  return name.derivedFrom?.kind === 'result';
}

// A list older than this is no list of today: the line under the holder says of which month it is.
const FRESH_LIST_MS = 30 * 24 * 60 * 60 * 1000;

/** The month of the list a name stands on, or its year, where the list is old; null for any other. */
export function oldListOf(name: HeldName, ctx: ProofCtx): string | null {
  const last = name.statedOn === null || isFromResult(name) ? null : lastDayOf(name.statedOn);
  return last === null || Date.parse(currentDay(ctx)) - Date.parse(last) <= FRESH_LIST_MS
    ? null
    : last.slice(0, name.statedOn?.length === 4 ? 4 : 7);
}

/** "List of October 2025, checked today." */
export function oldListLine(
  list: string,
  proof: { checkedAt: string; stale: boolean },
  t: TFunction,
  ctx: ProofCtx,
): string {
  const words = {
    list: formatPartDay(list, ctx.locale, 'full'),
    date: proofDate(dayOfCheck(proof.checkedAt, ctx), ctx),
  };
  if (proof.stale) {
    return t('common:proof.listConfirmed', words);
  }
  return checkedToday(proof.checkedAt, ctx)
    ? t('common:proof.listToday', words)
    : t('common:proof.listChecked', words);
}

/**
 * The line under a holder (D-1140): the source of the name and the day, of which month its list is
 * where that is old, or that the name is from the election result. Null where no proof of it is sent.
 */
export function presentNameLine(name: HeldName, t: TFunction, ctx: ProofCtx): string | null {
  if (name.meta === null) {
    return null;
  }
  const list = oldListOf(name, ctx);
  if (list !== null) {
    return oldListLine(list, name.meta, t, ctx);
  }
  return isFromResult(name)
    ? t('common:source.lineResult', { day: proofDayWords(name.meta, t, ctx) })
    : sourceLine(name.meta, t, ctx);
}

/**
 * The footing of a holder's name (D-1140). Its source says that it names the holder, or, for a name
 * worked out from a result, the winner. The day its list states stands with the day it was checked.
 * That another source differs is said, and never whom it names.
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
    sources: proof.sources.map((source) => ({
      ...source,
      value: said,
      checked: listAndCheck(name, source.checked, t, ctx),
    })),
    disputed: name.disputed ? t('common:proof.holderDisputed') : null,
  };
}

/** The day a list or its file states, over the day it was checked; the check alone where neither states one. */
export function listAndCheck(
  name: Pick<HeldName, 'statedOn' | 'statedBy'>,
  checked: string,
  t: TFunction,
  ctx: ProofCtx,
): string {
  if (name.statedOn === null) {
    return checked;
  }
  const date = formatPartDay(name.statedOn, ctx.locale, 'full');
  return name.statedBy === 'file'
    ? t('common:proof.listFile', { date, checked })
    : t('common:proof.listPrinted', { date, checked });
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
