// PIPE-derived (stage 10a): the files the stage writes, its counters and the shape of its facts. A
// derived fact carries the proof it is stored with (`meta`), because the `derived` mark (D-942 O-A)
// has no place in PIPE-confidence's evidence.
import {
  FieldMetaRowSchema,
  IsoDateSchema,
  IsoInstantSchema,
  SafeUrlSchema,
  SlugSchema,
  SourceKeySchema,
} from '@citizenrun/shared';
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
  elects: 'elects',
  facts: 'facts',
  supersededSourced: 'superseded_sourced',
  promotedReview: 'promoted_review',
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

/**
 * One line of the stage's `elects` file: a certified general winner whose term has not yet begun
 * or whose term-start rule is not cited. Kept separate from current `officeholders`.
 */
export const ElectRowSchema = z.strictObject({
  office_key: SlugSchema,
  person_key: SourceKeySchema,
  name: z.string().min(1).max(300),
  result_key: SourceKeySchema,
  election_date: IsoDateSchema,
  takes_office_on: IsoDateSchema.nullable(),
  basis: z.enum(['cited_term_start', 'window_start', 'unknown_start']),
  source_url: SafeUrlSchema.nullable(),
  checked_at: IsoInstantSchema,
});
export type ElectRow = z.infer<typeof ElectRowSchema>;

/**
 * One line of the stage's `superseded_sourced` file: a sourced officeholder key superseded by an
 * active verified holder change (appointment, special winner, or stated vacancy) so bundle
 * assembly removes the stale sourced row before merging derived placements.
 */
export const SupersededSourcedRowSchema = z.strictObject({
  holder_key: SourceKeySchema,
});
export type SupersededSourcedRow = z.infer<typeof SupersededSourcedRowSchema>;

/**
 * One line of the stage's `promoted_review` file: a person holding one office who won another
 * office where no verified state statute or constitution article prohibits simultaneous holding.
 * Both seats remain intact until reviewed.
 */
export const PromotedReviewRowSchema = z.strictObject({
  old_office_key: SlugSchema,
  old_office_type_id: z.string().min(1).max(80),
  new_office_key: SlugSchema,
  new_office_type_id: z.string().min(1).max(80),
  old_holder_key: SourceKeySchema,
  old_person_key: SourceKeySchema,
  new_person_key: SourceKeySchema,
  person_name: z.string().min(1).max(300),
  effective_date: IsoDateSchema,
  reason: z.string().min(1).max(120),
  source_url: SafeUrlSchema.nullable(),
  checked_at: IsoInstantSchema,
});
export type PromotedReviewRow = z.infer<typeof PromotedReviewRowSchema>;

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

/** `date` plus `days`, as `YYYY-MM-DD`. */
export function addDays(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const out = new Date(Date.UTC(y, m - 1, d + days));
  return out.toISOString().slice(0, 10);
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
