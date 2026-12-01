import { FormViewSchema } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { toFieldMapView } from './field-map.ts';

// A fixture field map in the stored snake_case of forms.field_map.
const STORED = {
  fields: [
    {
      pdf_name: 'Candidate Name',
      type: 'text',
      source: 'name',
      option_value: null,
      max_length: 40,
      note: 'Print as it appears on the ballot.',
    },
    {
      pdf_name: 'Party Choice',
      type: 'radio',
      source: 'party',
      option_value: 'Fixture Party',
      max_length: null,
      note: null,
    },
  ],
  never_fill: ['Signature', 'Notary Seal'],
  flatten: true,
  rows_per_sheet: 10,
};

describe('toFieldMapView', () => {
  it('maps every key to camelCase', () => {
    const view = toFieldMapView(STORED);
    expect(view).toEqual({
      fields: [
        {
          pdfName: 'Candidate Name',
          type: 'text',
          source: 'name',
          optionValue: null,
          maxLength: 40,
          note: 'Print as it appears on the ballot.',
        },
        {
          pdfName: 'Party Choice',
          type: 'radio',
          source: 'party',
          optionValue: 'Fixture Party',
          maxLength: null,
          note: null,
        },
      ],
      neverFill: ['Signature', 'Notary Seal'],
      flatten: true,
      rowsPerSheet: 10,
    });
    // The view is FormView.fieldMap exactly: no snake_case key is left.
    expect(FormViewSchema.shape.fieldMap.unwrap().strict().safeParse(view).success).toBe(true);
  });

  it('keeps null values', () => {
    const view = toFieldMapView({
      ...STORED,
      fields: [
        {
          pdf_name: 'Office',
          type: 'choice',
          source: 'office',
          option_value: null,
          max_length: null,
          note: null,
        },
      ],
      never_fill: [],
      flatten: false,
      rows_per_sheet: null,
    });
    expect(view.fields[0]).toEqual({
      pdfName: 'Office',
      type: 'choice',
      source: 'office',
      optionValue: null,
      maxLength: null,
      note: null,
    });
    expect(view.neverFill).toEqual([]);
    expect(view.flatten).toBe(false);
    expect(view.rowsPerSheet).toBeNull();
  });

  it('refuses a map with no fields', () => {
    expect(() => toFieldMapView({ ...STORED, fields: [] })).toThrow();
    expect(() => toFieldMapView(null)).toThrow();
    expect(() => toFieldMapView({ ...STORED, extra: 1 })).toThrow();
    expect(() =>
      toFieldMapView({
        ...STORED,
        fields: [{ ...STORED.fields[0], pdf_name: 'Line\nbreak' }],
      }),
    ).toThrow();
  });
});
