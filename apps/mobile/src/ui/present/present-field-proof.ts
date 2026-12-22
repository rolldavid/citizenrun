import { assertNever, formatDate } from '@citizenrun/shared';
import type { FieldMeta, TFunction } from '@citizenrun/shared';
import type { CardContext } from '@citizenrun/cards';

import type { Cadence, DerivedFrom, Proof } from '@/lib/view-models/depth.types';
import type { FactTileProps } from '@/ui/components/fact-tile';
import type { FieldProofProps } from '@/ui/components/field-proof-sheet';

import { sourceDomain } from './present-sources';

/** What a page binds a field proof to: how it closes, and how a mistake in it is reported. */
export type FieldProofBind = Pick<FieldProofProps, 'onOpenSource' | 'onReport' | 'onClose'>;

type ProofSource = FieldProofProps['sources'][number];
type FactMark = NonNullable<FactTileProps['mark']>;

/** The UTC day of an ISO instant. Throws RangeError when the instant does not parse. */
function dayOf(instant: string): string {
  if (Number.isNaN(Date.parse(instant))) {
    throw new RangeError('Not an instant.');
  }
  return instant.slice(0, 10);
}

/** "Checked Nov 9, 2026": the day a source was read, always with its year. */
function checkedOn(day: string, t: TFunction, ctx: CardContext): string {
  return t('common:proof.checked', { date: formatDate(day, ctx.locale, 'medium') });
}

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
function asOfDay(proof: Proof): string | null {
  return proof.asOf ?? (proof.meta === null ? null : dayOf(proof.meta.checkedAt));
}

/** One source of the sheet. A link that is not https is read as no link, and named as none. */
function sourceOf(
  sourceUrl: string | null,
  quote: string | null,
  checkedAt: string,
  value: string | null,
  t: TFunction,
  ctx: CardContext,
): ProofSource {
  const host = sourceDomain(sourceUrl);
  return {
    publisher: host ?? t('common:proof.noSource'),
    url: host === null ? null : sourceUrl,
    quote,
    checked: checkedOn(dayOf(checkedAt), t, ctx),
    value,
  };
}

/**
 * C-FieldProofSheet's props for one value (D-943 item 5): the value's own source with its quote and
 * the day it was checked, then every source that says something else with what it says; the
 * confidence in words, how often the source is checked, how the value was worked out, and how old
 * it is where it is past its target (D-945). Nothing is settled here: where sources differ, each is
 * named with its own value (D-944). `claimText` words a disagreeing source's value where it is
 * stored as a key; without it the value is printed as sent.
 */
export function presentFieldProof(
  label: string,
  value: string,
  proof: Proof,
  t: TFunction,
  ctx: CardContext,
  bind: FieldProofBind,
  claimText: (value: string | null) => string = (sent) => sent ?? t('common:notKnownYet'),
): FieldProofProps {
  const { meta } = proof;
  const disputed = isDisputed(proof);
  const sources: ProofSource[] = [];
  if (meta !== null) {
    sources.push(
      sourceOf(meta.sourceUrl, meta.quote, meta.checkedAt, disputed ? value : null, t, ctx),
    );
  }
  for (const claim of proof.conflict ?? []) {
    sources.push(sourceOf(claim.sourceUrl, null, claim.checkedAt, claimText(claim.value), t, ctx));
  }
  const cadence = proof.cadence === null ? null : cadenceWords(proof.cadence, t);
  const staleDay = proof.stale ? asOfDay(proof) : null;
  let stale: string | null = null;
  if (staleDay !== null) {
    const date = formatDate(staleDay, ctx.locale, 'medium');
    stale =
      cadence === null
        ? t('common:proof.staleNoCadence', { date })
        : t('common:proof.stale', { date, cadence });
  }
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
    stale,
    ...bind,
  };
}

/**
 * The one caption under a value that is disputed, past its freshness target, or worked out
 * (D-945): a dispute first, then age, then the derivation. A stale date carries its year when it is
 * not this year. Null for a value that is none of them, and for a value with no proof.
 */
export function presentFactMark(
  proof: Proof | null,
  t: TFunction,
  ctx: CardContext,
): FactMark | null {
  if (proof === null) {
    return null;
  }
  if (isDisputed(proof)) {
    return { kind: 'disputed', text: t('common:mark.disputed') };
  }
  const staleDay = proof.stale ? asOfDay(proof) : null;
  if (staleDay !== null) {
    const sameYear = Number(staleDay.slice(0, 4)) === ctx.now.getUTCFullYear();
    return {
      kind: 'stale',
      text: t('common:mark.stale', {
        date: formatDate(staleDay, ctx.locale, sameYear ? 'short' : 'medium'),
      }),
    };
  }
  if (proof.derivedFrom !== null) {
    return { kind: 'derived', text: derivedMark(proof.derivedFrom, t) };
  }
  return null;
}
