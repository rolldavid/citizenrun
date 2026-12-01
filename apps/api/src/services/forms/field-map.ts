import type { FormView } from '@citizenrun/shared';
import { z } from 'zod';

// The reader of the stored forms.field_map (D-334): the FieldMapSchema of B-forms
// with the same keys, enums and bounds, until that schema is exported from the shared package.

// Refuses U+0000 to U+001F and U+007F; a code-unit check, as the bundle schemas' text does.
const noControl = (s: string): boolean => {
  for (let i = 0; i < s.length; i += 1) {
    const code = s.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) {
      return false;
    }
  }
  return true;
};

const text = (max: number) => z.string().min(1).max(max).refine(noControl, 'control character');

const StoredFieldMapSchema = z.strictObject({
  fields: z
    .array(
      z.strictObject({
        pdf_name: text(200),
        type: z.enum(['text', 'checkbox', 'radio', 'choice']),
        source: z.enum(['name', 'address', 'office', 'district', 'election_date', 'party']),
        option_value: text(200).nullable(),
        max_length: z.int().min(1).max(10_000).nullable(),
        note: text(300).nullable(),
      }),
    )
    .min(1)
    .max(200),
  never_fill: z.array(text(200)).max(200),
  flatten: z.boolean(),
  rows_per_sheet: z.int().min(1).max(200).nullable(),
});

/** forms.field_map in the camelCase of FormView.fieldMap (D-334). Throws when the stored value breaks the shape. */
export function toFieldMapView(stored: unknown): NonNullable<FormView['fieldMap']> {
  const map = StoredFieldMapSchema.parse(stored);
  return {
    fields: map.fields.map((field) => ({
      pdfName: field.pdf_name,
      type: field.type,
      source: field.source,
      optionValue: field.option_value,
      maxLength: field.max_length,
      note: field.note,
    })),
    neverFill: [...map.never_fill],
    flatten: map.flatten,
    rowsPerSheet: map.rows_per_sheet,
  };
}
