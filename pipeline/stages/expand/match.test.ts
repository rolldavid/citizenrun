import { describe, expect, it } from 'vitest';
import { zzTemplate } from '../../__fixtures__/s04/zz-template-output.ts';
import type { GovernmentType, StateTemplate } from '../../templates/schema.ts';
import { TemplatePatternError, matchUnit, templatePatternErrors, traceUnitMatch } from './match.ts';
import type { ExpandUnit } from './units.ts';

function unit(fields: Partial<ExpandUnit>): ExpandUnit {
  return {
    key: 'census:990100',
    kind: 'county',
    name: 'Fixture Unit',
    population: null,
    censusActive: true,
    timezone: null,
    unitTypeCode: null,
    functionName: null,
    schoolLevel: null,
    countyGeoid: '99001',
    placeGeoid: null,
    ownDistrictKey: 'tiger:county:99001',
    exactViaKeys: ['tiger:county:99001'],
    ...fields,
  };
}

async function template(edit?: (t: StateTemplate) => void): Promise<StateTemplate> {
  const t = structuredClone(await zzTemplate());
  edit?.(t);
  return t;
}

/** A copy of the template's township type (elected false, no offices) under another key and kind. */
function typeLike(t: StateTemplate, fields: Partial<GovernmentType>): GovernmentType {
  const township = t.government_types.find((type) => type.key === 'township');
  if (township === undefined) {
    throw new Error('the fixture template has no township type');
  }
  return { ...structuredClone(township), ...fields };
}

describe('matchUnit', () => {
  it('the first matching government type wins', async () => {
    const t = await template((tt) => {
      tt.government_types.push(
        typeLike(tt, { key: 'county-any', kind: 'county', unit_type_codes: null }),
      );
    });
    expect(matchUnit(unit({ unitTypeCode: 1 }), t)).toEqual({ kind: 'government_type', index: 0 });
    expect(matchUnit(unit({ unitTypeCode: 7 }), t)).toEqual({ kind: 'government_type', index: 3 });
    expect(matchUnit(unit({ kind: 'city', unitTypeCode: 2 }), t)).toEqual({
      kind: 'government_type',
      index: 1,
    });
    expect(matchUnit(unit({ kind: 'school_district' }), t)).toEqual({ kind: 'none' });
  });

  it('school_levels narrows', async () => {
    const t = await template((tt) => {
      tt.government_types.push(
        typeLike(tt, {
          key: 'elementary',
          kind: 'school_district',
          unit_type_codes: null,
          school_levels: ['Elementary school system only'],
        }),
        typeLike(tt, { key: 'any-school', kind: 'school_district', unit_type_codes: null }),
      );
    });
    const school = (schoolLevel: string | null) => unit({ kind: 'school_district', schoolLevel });
    expect(matchUnit(school('Elementary school system only'), t)).toEqual({
      kind: 'government_type',
      index: 3,
    });
    expect(matchUnit(school('Secondary school system only'), t)).toEqual({
      kind: 'government_type',
      index: 4,
    });
    expect(matchUnit(school(null), t)).toEqual({ kind: 'government_type', index: 4 });
  });

  it('a special district matches by function name and a case-insensitive name pattern', async () => {
    const t = await template();
    const water = unit({ kind: 'special_district', functionName: '91 - Water supply utility' });
    expect(matchUnit({ ...water, name: 'FIXTURE WATER DISTRICT' }, t)).toEqual({
      kind: 'special_district',
      index: 1,
    });
    expect(matchUnit({ ...water, name: 'Fixture Waterfront District' }, t)).toEqual({
      kind: 'none',
    });
    expect(
      matchUnit(unit({ kind: 'special_district', functionName: '24 - Fire protection' }), t),
    ).toEqual({ kind: 'special_district', index: 0 });
    expect(matchUnit(unit({ kind: 'special_district', functionName: '61 - Library' }), t)).toEqual({
      kind: 'none',
    });
  });

  it('a pattern that does not compile fails template_pattern', async () => {
    const t = await template((tt) => {
      const block = tt.special_districts[1];
      if (block !== undefined) {
        block.classifier.name_patterns = ['(unclosed'];
      }
    });
    expect(templatePatternErrors(t)).toEqual(['special_districts.1.classifier.name_patterns.0']);
    const water = unit({ kind: 'special_district', functionName: '91 - Water supply utility' });
    expect(() => matchUnit(water, t)).toThrow(TemplatePatternError);
    expect(templatePatternErrors(await template())).toEqual([]);
  });
});

describe('traceUnitMatch', () => {
  /** Units of every family, for comparing the trace's choice with matchUnit's. */
  const UNITS: readonly ExpandUnit[] = [
    unit({ unitTypeCode: 1 }),
    unit({ unitTypeCode: 7 }),
    unit({ unitTypeCode: null }),
    unit({ kind: 'city', unitTypeCode: 2 }),
    unit({ kind: 'city', unitTypeCode: 3 }),
    unit({ kind: 'township', unitTypeCode: 3 }),
    unit({ kind: 'school_district', schoolLevel: 'Elementary school system only' }),
    unit({ kind: 'school_district', schoolLevel: null }),
    unit({ kind: 'special_district', functionName: '24 - Fire protection' }),
    unit({
      kind: 'special_district',
      functionName: '91 - Water supply utility',
      name: 'Fixture Water District',
    }),
    unit({
      kind: 'special_district',
      functionName: '91 - Water supply utility',
      name: 'Fixture Waterfront District',
    }),
    unit({ kind: 'special_district', functionName: '61 - Library' }),
    unit({ kind: 'special_district', functionName: null }),
  ];

  it('chooses exactly what matchUnit chooses, for every family and every added classifier', async () => {
    const t = await template((tt) => {
      tt.government_types.push(
        typeLike(tt, { key: 'county-any', kind: 'county', unit_type_codes: null }),
        typeLike(tt, {
          key: 'elementary',
          kind: 'school_district',
          unit_type_codes: null,
          school_levels: ['Elementary school system only'],
        }),
        typeLike(tt, { key: 'any-school', kind: 'school_district', unit_type_codes: null }),
      );
    });
    for (const item of UNITS) {
      const trace = traceUnitMatch(item, t);
      expect(trace.chosen).toEqual(matchUnit(item, t));
      expect(trace.errorPath).toBeNull();
    }
  });

  it('a duplicate selector matches too but is shadowed by the first', async () => {
    const t = await template((tt) => {
      const county = tt.government_types[0];
      if (county !== undefined) {
        tt.government_types.push({ ...structuredClone(county), key: 'county-again' });
      }
    });
    const trace = traceUnitMatch(unit({ unitTypeCode: 1 }), t);
    expect(trace.chosen).toEqual({ kind: 'government_type', index: 0 });
    expect(trace.matchCount).toBe(2);
    expect(trace.shadowed.map((item) => item.key)).toEqual(['county-again']);
  });

  it('a broad earlier type shadows a narrower later one and names each exclusion', async () => {
    const t = await template((tt) => {
      tt.government_types.unshift(
        typeLike(tt, { key: 'county-any', kind: 'county', unit_type_codes: null }),
      );
    });
    const trace = traceUnitMatch(unit({ unitTypeCode: 1 }), t);
    expect(trace.chosen).toEqual({ kind: 'government_type', index: 0 });
    expect(trace.shadowed.map((item) => item.key)).toEqual(['county']);
    expect(trace.considered.map((item) => [item.key, item.excludedBy])).toEqual([
      ['county-any', null],
      ['county', null],
      ['city', 'kind'],
      ['township', 'kind'],
    ]);
    const other = traceUnitMatch(unit({ unitTypeCode: 9 }), t);
    expect(other.considered[1]?.excludedBy).toBe('unit_type_code');
    expect(other.shadowed).toEqual([]);
  });

  it('special-district blocks are excluded by function name or name pattern', async () => {
    const t = await template();
    const water = unit({ kind: 'special_district', functionName: '91 - Water supply utility' });
    const front = traceUnitMatch({ ...water, name: 'Fixture Waterfront District' }, t);
    expect(front.chosen).toEqual({ kind: 'none' });
    expect(front.considered.map((item) => [item.key, item.excludedBy])).toEqual([
      ['fire-district', 'function_name'],
      ['water-district', 'name_pattern'],
    ]);
  });

  it('special-district blocks narrow by classifier.unit_keys when present', async () => {
    const t = await template((tt) => {
      const fire = tt.special_districts[0];
      if (fire !== undefined) {
        fire.classifier.unit_keys = ['census:990101'];
      }
    });
    const matched = unit({
      key: 'census:990101',
      kind: 'special_district',
      functionName: '24 - Fire protection',
      name: 'Fixture Fire District',
    });
    const skipped = unit({
      key: 'census:990102',
      kind: 'special_district',
      functionName: '24 - Fire protection',
      name: 'Fixture Fire District',
    });
    expect(matchUnit(matched, t)).toEqual({ kind: 'special_district', index: 0 });
    expect(matchUnit(skipped, t)).toEqual({ kind: 'none' });
    expect(traceUnitMatch(skipped, t).considered[0]?.excludedBy).toBe('unit_key');
  });

  it('special-district blocks match extra_unit_keys even when function or name differs', async () => {
    const t = await template((tt) => {
      const water = tt.special_districts[1];
      if (water !== undefined) {
        water.classifier.extra_unit_keys = ['census:990202'];
      }
    });
    const extra = unit({
      key: 'census:990202',
      kind: 'special_district',
      functionName: '99 - Other multi-function',
      name: 'Verified Services District',
    });
    expect(matchUnit(extra, t)).toEqual({ kind: 'special_district', index: 1 });
    expect(traceUnitMatch(extra, t).considered[1]?.matched).toBe(true);
  });

  it('a pattern that does not compile stops the trace where matchUnit throws, and only there', async () => {
    const t = await template((tt) => {
      const water = tt.special_districts[1];
      if (water !== undefined) {
        water.classifier.name_patterns = ['(unclosed'];
      }
      const fire = tt.special_districts[0];
      if (fire !== undefined) {
        tt.special_districts.push({
          ...structuredClone(fire),
          key: 'fire-later',
          classifier: { function_names: ['24 - Fire protection'], name_patterns: ['(unclosed'] },
        });
      }
    });
    const water = unit({ kind: 'special_district', functionName: '91 - Water supply utility' });
    expect(() => matchUnit(water, t)).toThrow(TemplatePatternError);
    const broken = traceUnitMatch(water, t);
    expect(broken.chosen).toBeNull();
    expect(broken.errorPath).toBe('special_districts.1.classifier.name_patterns.0');

    const fire = unit({ kind: 'special_district', functionName: '24 - Fire protection' });
    expect(matchUnit(fire, t)).toEqual({ kind: 'special_district', index: 0 });
    const later = traceUnitMatch(fire, t);
    expect(later.chosen).toEqual({ kind: 'special_district', index: 0 });
    expect(later.considered[2]?.excludedBy).toBe('pattern_error');
  });
});
