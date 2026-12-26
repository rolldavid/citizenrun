import { assertNever } from '@citizenrun/shared';
import type { FieldMeta, TFunction } from '@citizenrun/shared';

import type { Cadence, DerivedFrom, Proof } from '@/lib/view-models/depth.types';
import type { FactTileProps } from '@/ui/components/fact-tile';
import type { FieldProofProps } from '@/ui/components/field-proof-sheet';

import { sourceDomain } from './present-sources';
import { dayOfCheck, proofDate, sheetDayWords } from './proof-day';
import type { ProofCtx } from './proof-day';

/** What a page binds a field proof to: how it closes, and how a mistake in it is reported. */
export type FieldProofBind = Pick<FieldProofProps, 'onOpenSource' | 'onReport' | 'onClose'>;

type ProofSource = FieldProofProps['sources'][number];
type FactMark = NonNullable<FactTileProps['mark']>;

function confidenceWords(confidence: FieldMeta['confidence'], t: TFunction): string {
  switch (confidence) {
    case 'high':
      return t('common:ui.confidence.high');
    case 'medium':
      return t('common:ui.confidence.medium');
    case 'low':
      return t('common:ui.confidence.low');
    default:
      return assertNever(confidence);
  }
}

/** How often the source is checked, as a sentence without its full stop. */
function cadenceWords(cadence: Cadence, t: TFunction): string {
  switch (cadence) {
    case 'nightly':
      return t('common:proof.cadence.nightly');
    case 'hourly_in_filing_window':
      return t('common:proof.cadence.hourlyInFilingWindow');
    case 'daily':
      return t('common:proof.cadence.daily');
    case 'weekly':
      return t('common:proof.cadence.weekly');
    case 'monthly':
      return t('common:proof.cadence.monthly');
    case 'on_publication':
      return t('common:proof.cadence.onPublication');
    case 'yearly':
      return t('common:proof.cadence.yearly');
    default:
      return assertNever(cadence);
  }
}

/** How a derived value was worked out, as the sheet says it. A year is named only when it is known. */
function derivedWords(from: DerivedFrom, t: TFunction): string {
  switch (from.kind) {
    case 'result':
      return from.year === null
        ? t('common:proof.derived.resultUndated')
        : t('common:proof.derived.result', { year: String(from.year) });
    case 'term_length':
      return t('common:proof.derived.termLength');
    case 'candidate_list':
      return from.year === null
        ? t('common:proof.derived.candidateListUndated')
        : t('common:proof.derived.candidateList', { year: String(from.year) });
    default:
      return assertNever(from.kind);
  }
}

/** The same, as the one caption under a value. */
function derivedMark(from: DerivedFrom, t: TFunction): string {
  switch (from.kind) {
    case 'result':
      return from.year === null
        ? t('common:mark.derived.resultUndated')
        : t('common:mark.derived.result', { year: String(from.year) });
    case 'term_length':
      return t('common:mark.derived.termLength');
    case 'candidate_list':
      return from.year === null
        ? t('common:mark.derived.candidateListUndated')
        : t('common:mark.derived.candidateList', { year: String(from.year) });
    default:
      return assertNever(from.kind);
  }
}

/** True where another source says something else of the value. */
function isDisputed(proof: Proof): boolean {
  return proof.conflict !== null && proof.conflict.length > 0;
}

/** The day a value is as of: the source's own date, else the day it was checked. */
function asOfDay(proof: Proof, ctx: ProofCtx): string | null {
  const { asOf, meta } = proof;
  if (meta === null) {
    return asOf === null ? null : dayOfCheck(asOf, ctx);
  }
  // The API sends the UTC day of the check where the source states none.
  return asOf === null || asOf === meta.checkedAt.slice(0, 10)
    ? dayOfCheck(meta.checkedAt, ctx)
    : asOf;
}

/** The day a value past its target was last confirmed; null for any other. */
export function staleDayOf(proof: Proof, ctx: ProofCtx): string | null {
  return proof.stale ? asOfDay(proof, ctx) : null;
}

/** What stands where a source's host would: its address is kept back, or the value has no source. */
export function noAddressWords(withheld: boolean, t: TFunction): string {
  return withheld ? t('common:proof.withheld') : t('common:proof.noSource');
}

/** One source of the sheet. A link that is not https is read as no link, and named as none. */
function sourceOf(
  sourceUrl: string | null,
  quote: string | null,
  checked: string,
  value: string | null,
  withheld: boolean,
  t: TFunction,
): ProofSource {
  const host = sourceDomain(sourceUrl);
  return {
    publisher: host ?? noAddressWords(withheld, t),
    url: host === null ? null : sourceUrl,
    quote,
    checked,
    value,
  };
}

/**
 * C-FieldProofSheet's props for one value (D-943 item 5): the value's own source with its quote and
 * the day it was checked, then every source that says something else with what it says; the
 * confidence in words, how often the source is checked, and how the value was worked out. A value
 * past its target says so once, with the day of its own source (D-945, D-1140); `stale` is that
 * sentence only where the value has no source to stand under. Nothing is settled here: where sources differ, each is
 * named with its own value (D-944). `claimText` words a disagreeing source's value where it is
 * stored as a key; without it the value is printed as sent.
 */
export function presentFieldProof(
  label: string,
  value: string,
  proof: Proof,
  t: TFunction,
  ctx: ProofCtx,
  bind: FieldProofBind,
  claimText: (value: string | null) => string = (sent) => sent ?? t('common:notKnownYet'),
): FieldProofProps {
  const { meta } = proof;
  const disputed = isDisputed(proof);
  const staleDay = staleDayOf(proof, ctx);
  const late = staleDay === null ? null : sheetDayWords([staleDay], true, t, ctx);
  const sources: ProofSource[] = [];
  if (meta !== null) {
    const checked = late ?? sheetDayWords([meta.checkedAt], false, t, ctx);
    sources.push(
      sourceOf(
        meta.sourceUrl,
        meta.quote,
        checked,
        disputed ? value : null,
        meta.sourceWithheld === true,
        t,
      ),
    );
  }
  for (const claim of proof.conflict ?? []) {
    const checked = sheetDayWords([claim.checkedAt], false, t, ctx);
    sources.push(
      sourceOf(
        claim.sourceUrl,
        null,
        checked,
        claimText(claim.value),
        claim.sourceWithheld === true,
        t,
      ),
    );
  }
  const cadence = proof.cadence === null ? null : cadenceWords(proof.cadence, t);
  return {
    label,
    value,
    sources,
    confidence: meta === null ? null : confidenceWords(meta.confidence, t),
    ...(meta === null ? {} : { confidenceLevel: meta.confidence }),
    cadence,
    derived: proof.derivedFrom === null ? null : derivedWords(proof.derivedFrom, t),
    ruleCitation: meta?.ruleCitation ?? null,
    disputed: disputed && sources.length >= 2 ? t('common:proof.disputed') : null,
    stale: meta === null ? late : null,
    ...bind,
  };
}

/**
 * The one caption under a value that is disputed, past its freshness target, or worked out
 * (D-945): a dispute first, then age, then the derivation. A stale date carries its year when it is
 * not this year. Null for a value that is none of them, and for a value with no proof.
 */
export function presentFactMark(proof: Proof | null, t: TFunction, ctx: ProofCtx): FactMark | null {
  if (proof === null) {
    return null;
  }
  if (isDisputed(proof)) {
    return { kind: 'disputed', text: t('common:mark.disputed') };
  }
  const staleDay = staleDayOf(proof, ctx);
  if (staleDay !== null) {
    return {
      kind: 'stale',
      text: t('common:mark.stale', { date: proofDate(staleDay, ctx) }),
    };
  }
  if (proof.derivedFrom !== null) {
    return { kind: 'derived', text: derivedMark(proof.derivedFrom, t) };
  }
  return null;
}
