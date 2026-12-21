import { describe, expect, it } from 'vitest';
import { foldUnitName, placeGroup, resolveInventoryContest } from './resolve.ts';
import type { InventoryOfficeRef, UnitIndexEntry } from './resolve.ts';
import { loadLocalContestRules } from './rules.ts';

const rules = (await loadLocalContestRules()).filter((r) => ['DE', 'VT'].includes(r.state));
function unit(key: string, name: string, code: string): UnitIndexEntry {
  return {
    key,
    kind: code ? 'county' : 'city',
    name,
    folded: foldUnitName(name, []),
    active: true,
    countyGeoids: code ? [code] : [],
  };
}
const units = [
  unit('census:101811', 'New Castle County', '10003'),
  unit('census:124143', 'Kent County', '10001'),
  unit('census:193140', 'Sussex County', '10005'),
  unit('census:161529', 'Wilmington city', ''),
  unit('census:910001', 'Addison County', '50001'),
];
const group = {
  source: 'de-sos-results',
  officeText: '',
  districtText: null,
  jurisdictionText: null,
  countyFips: null,
};
describe('Delaware and Vermont inventory mapping', () => {
  it('keeps Delaware district and county boundaries and excludes bare or ambiguous titles', () => {
    const de = (officeText: string) => placeGroup({ ...group, officeText }, rules, units, 'DE');
    for (const [title, key] of [
      ['New Castle County Council District 12', 'DE|census:101811|county-commission|12'],
      ['KC Levy Court District 3', 'DE|census:124143|county-commission|3'],
      ['Sussex County Council District 1', 'DE|census:193140|county-commission|1'],
      ['Wilm City Council District 8', 'DE|census:161529|city-council|8'],
      ['New Castle County Executive', 'DE|census:101811|county-executive|all'],
      ['Kent County Register of Wills', 'DE|census:124143|county-row-other|all'],
      ['City of Wilmington Mayor', 'DE|census:161529|mayor|all'],
    ] as const)
      expect(de(title)).toMatchObject({ key });
    for (const title of [
      'Wilm City Council District 9',
      'Levy Court District 4',
      'Wilmington City Council at Large',
      'NC County Council District 1',
      'New Castle County Council District 13',
      'SC Sheriff Deputy',
      'State Representative District 3',
    ])
      expect(de(title)).toHaveProperty('reason');
  });
  it('uses the Vermont export district or the MEDSL county code, never the reporting town', () => {
    for (const [officeText, type] of [
      ['Sheriff', 'sheriff'],
      ["State's Attorney", 'district-attorney'],
      ['High Bailiff', 'county-row-other'],
      ['Probate Judge', 'trial-judge'],
    ] as const) {
      const row = {
        ...group,
        source: 'vt-sos-results',
        officeText,
        districtText: 'Addison',
        jurisdictionText: 'Albany',
      };
      const key = 'VT|census:910001|' + type + '|all';
      expect(placeGroup(row, rules, units, 'VT')).toMatchObject({ key });
      expect(placeGroup({ ...row, districtText: null }, rules, units, 'VT')).toHaveProperty(
        'reason',
      );
      const medsl = {
        ...row,
        source: 'medsl',
        officeText: officeText.toUpperCase(),
        districtText: null,
      };
      expect(placeGroup({ ...medsl, countyFips: '50001' }, rules, units, 'VT')).toMatchObject({
        key,
      });
      expect(placeGroup(medsl, rules, units, 'VT')).toHaveProperty('reason');
    }
  });
  it('requires the exact probate title even when the only other office is an assistant judge', () => {
    const row = {
      ...group,
      source: 'vt-sos-results',
      officeText: 'Probate Judge',
      districtText: 'Addison',
    };
    const other: InventoryOfficeRef = {
      slug: 'assistant',
      identity: 'fixture',
      jurisdiction_key: 'census:910001',
      office_type_id: 'trial-judge',
      district_key: 'tiger:county:50001',
      title: 'Addison County Assistant Judge',
    };
    const resolve = (offices: InventoryOfficeRef[]) =>
      resolveInventoryContest(row, { state: 'VT', rules, units, offices });
    const probate = { ...other, title: 'Addison County Probate Judge', slug: 'probate' };
    expect(resolve([other])).toHaveProperty('reason');
    expect(resolve([other, probate])).toMatchObject({ officeSlug: 'probate' });
    expect(resolve([probate, { ...probate, slug: 'ambiguous' }])).toHaveProperty('reason');
  });
});
