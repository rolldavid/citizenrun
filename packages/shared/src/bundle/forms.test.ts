import { describe, expect, it } from 'vitest';
import { BFormSchema, FieldMapSchema } from './schemas.ts';

// TEST-bundle-schema, the forms file (B-forms): one fixture row of the fixture state ZZ.

const SHA = 'a'.repeat(64);

function field(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    pdf_name: 'FixtureName',
    type: 'text',
    source: 'name',
    option_value: null,
    max_length: null,
    note: null,
    ...overrides,
  };
}

function fieldMap(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return { fields: [field()], never_fill: [], flatten: true, rows_per_sheet: null, ...overrides };
}

function row(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    source_key: 'ZZ|https://example.test/fixture-declaration.pdf',
    state: 'ZZ',
    office_type_id: null,
    jurisdiction_key: null,
    kind: 'declaration',
    ballot_line: null,
    title: 'Fixture Declaration of Candidacy',
    source_url: 'https://example.test/fixture-declaration.pdf',
    asset: `../../assets/forms/${SHA}.pdf`,
    sha256: SHA,
    field_map: fieldMap(),
    status: 'fillable',
    check_by_hand: false,
    checked_at: '2027-01-15T06:00:00.000Z',
    ...overrides,
  };
}

function ok(value: Record<string, unknown>): boolean {
  return BFormSchema.safeParse(value).success;
}

describe('B-forms', () => {
  it('accepts a fillable row and a link-only row', () => {
    expect(BFormSchema.parse(row())).toEqual(row());
    expect(ok(row({ status: 'link_only', field_map: null }))).toBe(true);
    expect(FieldMapSchema.parse(fieldMap())).toEqual(fieldMap());
  });

  it('a fillable row needs a field map', () => {
    expect(ok(row({ status: 'fillable', field_map: null }))).toBe(false);
  });

  it('links are https only', () => {
    for (const url of [
      'http://example.test/x.pdf',
      'javascript:alert(1)',
      'data:application/pdf,x',
    ]) {
      expect(ok(row({ source_url: url })), url).toBe(false);
    }
  });

  it('strict rows', () => {
    expect(ok(row({ extra: 1 }))).toBe(false);
    expect(ok(row({ field_map: fieldMap({ extra: 1 }) }))).toBe(false);
    expect(ok(row({ field_map: fieldMap({ fields: [field({ extra: 1 })] }) }))).toBe(false);
  });

  it('field map limits', () => {
    const fields = (n: number) =>
      Array.from({ length: n }, (_, i) => field({ pdf_name: `Field${String(i)}` }));
    const names = (n: number) => Array.from({ length: n }, (_, i) => `Field${String(i)}`);
    const maps: [string, Record<string, unknown>, boolean][] = [
      ['0 fields', fieldMap({ fields: [] }), false],
      ['1 field', fieldMap({ fields: fields(1) }), true],
      ['200 fields', fieldMap({ fields: fields(200) }), true],
      ['201 fields', fieldMap({ fields: fields(201) }), false],
      ['200 never_fill', fieldMap({ never_fill: names(200) }), true],
      ['201 never_fill', fieldMap({ never_fill: names(201) }), false],
      ['rows_per_sheet 0', fieldMap({ rows_per_sheet: 0 }), false],
      ['rows_per_sheet 1', fieldMap({ rows_per_sheet: 1 }), true],
      ['rows_per_sheet 200', fieldMap({ rows_per_sheet: 200 }), true],
      ['rows_per_sheet 201', fieldMap({ rows_per_sheet: 201 }), false],
      ['max_length 0', fieldMap({ fields: [field({ max_length: 0 })] }), false],
      ['max_length 1', fieldMap({ fields: [field({ max_length: 1 })] }), true],
      ['max_length 10000', fieldMap({ fields: [field({ max_length: 10_000 })] }), true],
      ['max_length 10001', fieldMap({ fields: [field({ max_length: 10_001 })] }), false],
      ['type button', fieldMap({ fields: [field({ type: 'button' })] }), false],
      ['source phone', fieldMap({ fields: [field({ source: 'phone' })] }), false],
    ];
    for (const [label, map, expected] of maps) {
      expect(ok(row({ field_map: map })), label).toBe(expected);
      expect(FieldMapSchema.safeParse(map).success, label).toBe(expected);
    }
  });

  it('keys and enums', () => {
    expect(ok(row({ sha256: `A${'a'.repeat(63)}` }))).toBe(false);
    expect(ok(row({ asset: '..\\..\\assets\\forms\\x.pdf' }))).toBe(false);
    expect(ok(row({ asset: `../../${'a'.repeat(295)}` }))).toBe(false);
    expect(`../../${'a'.repeat(295)}`).toHaveLength(301);
    expect(ok(row({ asset: `../../${'a'.repeat(294)}` }))).toBe(true);
    expect(ok(row({ ballot_line: 'party:Democratic' }))).toBe(false);
    expect(ok(row({ ballot_line: 'party:democratic' }))).toBe(true);
    expect(ok(row({ ballot_line: 'independent' }))).toBe(true);
    expect(ok(row({ kind: 'oath' }))).toBe(false);
    expect(ok(row({ title: 'Fixture\u0007Form' }))).toBe(false);
    expect(ok(row({ title: 'a'.repeat(301) }))).toBe(false);
    expect(ok(row({ title: 'a'.repeat(300) }))).toBe(true);
  });
});
