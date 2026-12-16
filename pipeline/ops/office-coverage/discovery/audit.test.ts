import { describe, expect, it } from 'vitest';
import type { OfficeEntry } from '../../../templates/schema.ts';
import {
  ZZ,
  electedCounty,
  entryLike,
  fixtureTemplate,
  fixtureExpandUnit,
  typeLike,
} from './__fixtures__/zz-discovery.fixtures.ts';
import { auditTemplate, unusedSelectors } from './audit.ts';
import { traceUnit } from './trace.ts';

function byDistrict(labelPattern: string, count: number): OfficeEntry['seats'] {
  return {
    arrangement: 'by_district',
    count: null,
    district_count: {
      value: count,
      source_url: 'https://example.test/zz/code',
      quote: 'Fixture text.',
      citation: 'ZZ Fixture Code 2',
    },
    label_pattern: labelPattern,
  };
}

const codes = (findings: readonly { code: string; path: string; relatedPath: string | null }[]) =>
  findings.map((item) => [item.code, item.path, item.relatedPath]);

describe('auditTemplate', () => {
  it('the fixture template has no finding', async () => {
    expect(auditTemplate(ZZ, await fixtureTemplate())).toEqual([]);
  });

  it('a duplicate selector and a shadowed rule are told apart', async () => {
    const t = await fixtureTemplate((tt) => {
      const county = tt.government_types[0];
      if (county === undefined) {
        return;
      }
      tt.government_types.push(
        { ...structuredClone(county), key: 'county-again' },
        typeLike(tt, { key: 'county-any', kind: 'county', unit_type_codes: null }),
      );
      tt.government_types.unshift(
        typeLike(tt, { key: 'county-wide', kind: 'county', unit_type_codes: [1, 7] }),
      );
    });
    expect(codes(auditTemplate(ZZ, t))).toEqual([
      ['shadowed_selector', 'government_types.1', 'government_types.0'],
      ['duplicate_selector', 'government_types.4', 'government_types.1'],
    ]);
  });

  it('a special-district block covered by an earlier one is shadowed', async () => {
    const t = await fixtureTemplate((tt) => {
      const fire = tt.special_districts[0];
      if (fire === undefined) {
        return;
      }
      tt.special_districts.push(
        {
          ...structuredClone(fire),
          key: 'fire-named',
          classifier: { function_names: ['24 - Fire protection'], name_patterns: ['\\bfire\\b'] },
        },
        { ...structuredClone(fire), key: 'fire-again' },
      );
    });
    expect(codes(auditTemplate(ZZ, t))).toEqual([
      ['shadowed_selector', 'special_districts.2', 'special_districts.0'],
      ['duplicate_selector', 'special_districts.3', 'special_districts.0'],
    ]);
  });

  it('two entries of one office type that meet are a duplicate rule; additive seats are not', async () => {
    const t = await fixtureTemplate((tt) => {
      tt.government_types[0] = electedCounty(tt, [
        entryLike(tt, { key: 'commission-a' }),
        entryLike(tt, {
          key: 'commission-districts',
          seats: byDistrict('District {n}', 3),
        }),
        entryLike(tt, { key: 'commission-b' }),
        entryLike(tt, {
          key: 'commission-named',
          applies_to: { name_pattern: '^Fixture Home', population_min: null, population_max: null },
        }),
        entryLike(tt, { key: 'commission-chair', title: '{jurisdiction} Commission Chair' }),
        entryLike(tt, { key: 'commission-districts-again', seats: byDistrict('District {n}', 2) }),
        entryLike(tt, { key: 'commission-wards', seats: byDistrict('Ward {n}', 2) }),
      ]);
    });
    expect(auditTemplate(ZZ, t).map((item) => [item.code, item.ruleKey, item.relatedPath])).toEqual(
      [
        ['duplicate_rule', 'commission-b', 'government_types.0.offices.0'],
        ['duplicate_rule', 'commission-named', 'government_types.0.offices.0'],
        ['duplicate_rule', 'commission-districts-again', 'government_types.0.offices.1'],
      ],
    );
  });

  it('population ranges that leave a population no entry takes are gaps', async () => {
    const t = await fixtureTemplate((tt) => {
      tt.government_types[0] = electedCounty(tt, [
        entryLike(tt, {
          key: 'commission-small',
          applies_to: { name_pattern: null, population_min: null, population_max: 9_999 },
        }),
        entryLike(tt, {
          key: 'commission-large',
          applies_to: { name_pattern: null, population_min: 10_001, population_max: 400_000 },
        }),
      ]);
    });
    expect(auditTemplate(ZZ, t).map((item) => [item.code, item.ruleKey, item.detail])).toEqual([
      ['population_gap', 'commission-small', 'county-commission:10000-10000'],
      ['population_gap', 'commission-small', 'county-commission:400001-'],
    ]);
  });

  it('a statewide redirect to an entry the template lacks is unresolved', async () => {
    const t = await fixtureTemplate((tt) => {
      const water = tt.special_districts[1];
      const fire = tt.special_districts[0];
      if (water !== undefined && fire !== undefined) {
        water.elected = { ...water.elected, value: true };
        water.statewide_seats = ['governor', 'trustee-at-large'];
        fire.statewide_seats = ['governor'];
      }
    });
    expect(auditTemplate(ZZ, t).map((item) => [item.code, item.ruleKey, item.detail])).toEqual([
      ['redirect_with_offices', 'fire-district', '1'],
      ['redirect_unresolved', 'water-district', 'trustee-at-large'],
    ]);
  });
});

describe('unusedSelectors', () => {
  it('names the classifiers and entries no traced unit reaches', async () => {
    const t = await fixtureTemplate((tt) => {
      tt.government_types[0] = electedCounty(tt, [
        entryLike(tt, {}),
        entryLike(tt, {
          key: 'commission-named',
          office_type: 'county-executive',
          applies_to: { name_pattern: '^Fixture Home', population_min: null, population_max: null },
        }),
      ]);
    });
    const traces = [
      traceUnit(ZZ, fixtureExpandUnit({ key: 'census:990001' }), t),
      traceUnit(ZZ, fixtureExpandUnit({ key: 'census:990002', kind: 'city', unitTypeCode: 2 }), t),
    ];
    expect(unusedSelectors(ZZ, t, traces).map((item) => [item.code, item.ruleKey])).toEqual([
      ['unused_rule', 'commission-named'],
    ]);
    expect(unusedSelectors(ZZ, t, [])).toEqual([]);
  });
});
