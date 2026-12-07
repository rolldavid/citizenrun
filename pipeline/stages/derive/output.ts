// PIPE-derived (stage 10a): the files the stage writes, its counters and the shape of its facts. A
// derived fact carries the proof it is stored with (`meta`), because the `derived` mark (D-942 O-A)
// has no place in PIPE-confidence's evidence.
import { FieldMetaRowSchema } from '@citizenrun/shared';
import type { FieldMetaRow } from '@citizenrun/shared';
import { z } from 'zod';
import type { Evidence } from '../../lib/confidence.ts';
import { FactSchema } from '../../lib/facts.ts';
import type { Fact } from '../../lib/facts.ts';

export const DERIVE_STAGE = 's10-derive';

/** The files `s10-derive` writes, by their `writeRows` names. */
export const S10_DERIVE_FILES = {
  people: 'people',
  personAliases: 'person_aliases',
  officeholders: 'officeholders',
  facts: 'facts',
} as const;

/** The counters of PIPE-derived's outputs, in the order the `derive` check lists them. */
export const DERIVE_COUNTS = [
  'derived_holders',
  'term_unknown',
  'holder_conflict',
  'not_running_true',
  'not_running_false',
  'term_limited_true',
  'term_limited_false',
  'vacancies',
  'vacancy_seat_unknown',
] as const;

/** The name of the stage's non-blocking check that carries its counts. */
export const DERIVE_CHECK = 'derive';

/** One line of the stage's `facts` file: a fact and the proof the bundle stores with its value. */
export const DerivedFactSchema = z.strictObject({
  ...FactSchema.shape,
  meta: FieldMetaRowSchema,
});
export type DerivedFact = Fact & { readonly meta: FieldMetaRow };

export type Counts = Record<string, number>;

export function bump(counts: Counts, name: string, by = 1): void {
  counts[name] = (counts[name] ?? 0) + by;
}

/** The counters with every listed name present, at 0 when nothing counted it. */
export function emptyCounts(): Counts {
  return Object.fromEntries(DERIVE_COUNTS.map((name) => [name, 0]));
}

/** The evidence of a derived fact, mirroring its proof (the merge stores `meta` as it is). */
export function proofEvidence(value: Fact['value'], meta: FieldMetaRow): Evidence {
  return {
    kind: 'dataset',
    value,
    source_url: meta.source_url,
    quote: meta.quote,
    rule_citation: meta.rule_citation ?? null,
    checked_at: meta.checked_at,
  };
}

export function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

const MS_PER_DAY = 86_400_000;

/** Days since 1970-01-01 of a `YYYY-MM-DD` date. */
export function dayNumber(date: string): number {
  return Date.parse(`${date}T00:00:00.000Z`) / MS_PER_DAY;
}

/** `date` plus `years` (a fraction of a year counts in whole months), as `YYYY-MM-DD`. */
export function addYears(date: string, years: number): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const months = Math.round(years * 12);
  const out = new Date(Date.UTC(y, m - 1 + months, d));
  return out.toISOString().slice(0, 10);
}

/** A holder that has not left the seat: no `until`, or an `until` of today or later. */
export function isCurrentHolder(holder: { readonly until: string | null }, today: string): boolean {
  return holder.until === null || holder.until >= today;
}

/** One seat: the office has one seat and no larger body (L-holders-up-next). */
export function isSingleSeat(office: {
  readonly seats: number;
  readonly body_size: number | null;
}): boolean {
  return office.seats === 1 && (office.body_size === null || office.body_size === 1);
}
