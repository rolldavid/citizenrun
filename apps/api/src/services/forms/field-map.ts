import { FieldMapSchema } from '@citizenrun/shared';
import type { FormView } from '@citizenrun/shared';

// The reader of the stored forms.field_map (D-334): the shared FieldMapSchema of B-forms.

/** forms.field_map in the camelCase of FormView.fieldMap (D-334). Throws when the stored value breaks the shape. */
export function toFieldMapView(stored: unknown): NonNullable<FormView['fieldMap']> {
  const map = FieldMapSchema.parse(stored);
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
