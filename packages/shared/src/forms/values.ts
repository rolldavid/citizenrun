import type { FormView } from '../schemas/civic.ts';

/** The runner facts a field map may name as a field's source (PIPE-forms). */
export type FormSource = 'name' | 'address' | 'office' | 'district' | 'election_date' | 'party';

/** One value per source; null when the runner has none. */
export type FormValues = Readonly<Record<FormSource, string | null>>;

/** The camelCase field map of FormView (nullable: a link-only form has none). */
export type FormFieldMap = FormView['fieldMap'];

/** NFKC, trimmed, lower-cased: how a typed value is compared with a checkbox, radio or choice option. */
export function normaliseOption(s: string): string {
  return s.normalize('NFKC').trim().toLowerCase();
}

/** Length in code points, the unit of a PDF field's MaxLen. */
export function codePointLength(s: string): number {
  return Array.from(s).length;
}
