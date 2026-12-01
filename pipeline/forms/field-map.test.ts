import type { FieldMap } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { DataFileError, parseYamlWith } from '../lib/yaml.ts';
import {
  FieldMapFileSchema,
  checkFieldMap,
  describeFields,
  fieldMapSkeleton,
  toFormFieldMap,
  toRowFieldMap,
} from './field-map.ts';
import type { FieldMapFile } from './field-map.ts';
import { fixtureEveryField } from './forms.fixtures.ts';

const SHA = 'a'.repeat(64);
const LABEL = 'data/forms/zz/zz-fixture-notice.fieldmap.yaml';

const EXAMPLE = `form_id: zz-fixture-notice
sha256: ${SHA}
flatten: true
rows_per_sheet: null
never_fill: [sig, oath_initials]
fields:
  - { pdf_name: name, type: text, source: name, option_value: null, max_length: 20, note: null }
  - { pdf_name: party_dem, type: checkbox, source: party, option_value: dem, max_length: null, note: Fixture note }
`;

function parse(text: string): FieldMapFile {
  return parseYamlWith(text, LABEL, FieldMapFileSchema);
}

type MapField = FieldMap['fields'][number];

function mapField(
  pdfName: string,
  type: MapField['type'],
  extra: Partial<MapField> = {},
): MapField {
  return {
    pdf_name: pdfName,
    type,
    source: 'name',
    option_value: null,
    max_length: null,
    note: null,
    ...extra,
  };
}

describe('the field map file', () => {
  it("08's example parses", () => {
    const file = parse(EXAMPLE);
    expect(file.form_id).toBe('zz-fixture-notice');
    expect(file.never_fill).toEqual(['sig', 'oath_initials']);
    expect(file.fields[1]).toEqual({
      pdf_name: 'party_dem',
      type: 'checkbox',
      source: 'party',
      option_value: 'dem',
      max_length: null,
      note: 'Fixture note',
    });
  });

  it('an extra key fails with its path', () => {
    expect(() => parse(`${EXAMPLE}extra: true\n`)).toThrow(DataFileError);
    try {
      parse(EXAMPLE.replace('note: null }', 'note: null, colour: red }'));
      expect.unreachable();
    } catch (error) {
      expect((error as DataFileError).problems[0]).toContain('fields[0].colour');
    }
  });

  it('toFormFieldMap gives the camelCase keys with values unchanged', () => {
    expect(toFormFieldMap(parse(EXAMPLE))).toEqual({
      fields: [
        {
          pdfName: 'name',
          type: 'text',
          source: 'name',
          optionValue: null,
          maxLength: 20,
          note: null,
        },
        {
          pdfName: 'party_dem',
          type: 'checkbox',
          source: 'party',
          optionValue: 'dem',
          maxLength: null,
          note: 'Fixture note',
        },
      ],
      neverFill: ['sig', 'oath_initials'],
      flatten: true,
      rowsPerSheet: null,
    });
  });

  it('toRowFieldMap drops form_id and sha256, keys in the stored order', () => {
    const row = toRowFieldMap(parse(EXAMPLE));
    expect(Object.keys(row)).toEqual(['fields', 'never_fill', 'flatten', 'rows_per_sheet']);
    expect(row).not.toHaveProperty('form_id');
    expect(row).not.toHaveProperty('sha256');
    expect(Object.keys(row.fields[0] ?? {})).toEqual([
      'pdf_name',
      'type',
      'source',
      'option_value',
      'max_length',
      'note',
    ]);
  });
});

describe('checkFieldMap', () => {
  const correct: FieldMap = {
    fields: [
      mapField('name', 'text', { max_length: 20 }),
      mapField('address', 'text', { source: 'address' }),
      mapField('party_dem', 'checkbox', { source: 'party', option_value: 'dem' }),
      mapField('line', 'radio', { source: 'party', option_value: 'ind' }),
      mapField('district', 'choice', { source: 'district' }),
    ],
    never_fill: ['sig', 'oath_initials'],
    flatten: true,
    rows_per_sheet: null,
  };

  it('a correct map has no problem', async () => {
    expect(await checkFieldMap(await fixtureEveryField(), correct)).toEqual([]);
  });

  it('reports each of the seven problems once', async () => {
    const map: FieldMap = {
      fields: [
        mapField('no_such_field', 'text'),
        mapField('party_dem', 'text'),
        mapField('sig', 'text'),
        mapField('line', 'radio', { option_value: 'green' }),
        mapField('oath_initials', 'text'),
        mapField('name', 'text', { max_length: 30 }),
        mapField('district', 'choice', { option_value: '2' }),
      ],
      never_fill: ['oath_initials', 'no_such_box'],
      flatten: true,
      rows_per_sheet: null,
    };
    const problems = await checkFieldMap(await fixtureEveryField(), map);
    expect(problems).toEqual([
      { pdfName: 'no_such_field', problem: 'missing' },
      { pdfName: 'party_dem', problem: 'wrong_type' },
      { pdfName: 'sig', problem: 'signature_or_button' },
      { pdfName: 'line', problem: 'option_missing' },
      { pdfName: 'oath_initials', problem: 'mapped_and_never_fill' },
      { pdfName: 'name', problem: 'max_length_differs' },
      { pdfName: 'no_such_box', problem: 'never_fill_missing' },
    ]);
  });

  it('a map with no limit where the PDF has one differs', async () => {
    const map = { ...correct, fields: [mapField('name', 'text')] };
    expect(await checkFieldMap(await fixtureEveryField(), map)).toEqual([
      { pdfName: 'name', problem: 'max_length_differs' },
    ]);
  });
});

describe('describeFields', () => {
  it('lists every field with its type, limit, options and page', async () => {
    const fields = await describeFields(await fixtureEveryField());
    expect(fields.map((f) => [f.pdfName, f.libraryType])).toEqual([
      ['name', 'text'],
      ['address', 'text'],
      ['party_dem', 'checkbox'],
      ['line', 'radio'],
      ['district', 'dropdown'],
      ['oath_initials', 'text'],
      ['print', 'button'],
      ['sig', 'signature'],
    ]);
    expect(fields[0]).toMatchObject({ maxLength: 20, page: 1 });
    expect(fields[3]?.options).toEqual(['dem', 'ind']);
    expect(fields[7]?.page).toBe(1);
  });

  it('the skeleton puts every signature in never_fill and parses once a field is filled in', async () => {
    const skeleton = fieldMapSkeleton(
      'zz-fixture-notice',
      SHA,
      await describeFields(await fixtureEveryField()),
    );
    expect(skeleton).toContain('never_fill: ["sig"]');
    expect(skeleton.match(/^ {2}# - /gm)).toHaveLength(8);
    const edited = skeleton.replace(
      'fields:\n',
      'fields:\n  - { pdf_name: name, type: text, source: name, option_value: null, max_length: 20, note: null }\n',
    );
    expect(parse(edited).fields).toHaveLength(1);
  });
});
