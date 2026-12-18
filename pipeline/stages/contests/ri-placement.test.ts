import { describe, expect, it } from 'vitest';
import { foldUnitName, placeGroup } from './resolve.ts';
import type { UnitIndexEntry } from './resolve.ts';
import { loadLocalContestRules } from './rules.ts';

const rules = (await loadLocalContestRules()).filter((r) => r.state === 'RI');
function unit(key: string, kind: 'city' | 'township', name: string): UnitIndexEntry {
  return { key, kind, name, folded: foldUnitName(name, []), active: true, countyGeoids: [] };
}
const units = [
  unit('census:910001', 'city', 'Providence city'),
  unit('census:910002', 'township', 'North Providence town'),
  unit('census:910003', 'township', 'South Kingstown town'),
  unit('census:910004', 'city', 'East Providence city'),
  unit('census:910005', 'township', 'Cumberland town'),
  unit('census:910006', 'township', 'New Shoreham town'),
  unit('census:910007', 'township', 'Portsmouth town'),
];
function place(officeText: string, source = 'ri-boe-results', inventory = units) {
  return placeGroup(
    { source, officeText, districtText: null, jurisdictionText: null, countyFips: null },
    rules,
    inventory,
    'RI',
  );
}
describe('Rhode Island Board of Elections municipal titles', () => {
  it('places the whole municipality, retaining the city and town distinction', () => {
    for (const [officeText, key] of [
      ['Mayor City of Providence', 'RI|census:910001|mayor|all'],
      ['Mayor TOWN OF NORTH PROVIDENCE', 'RI|census:910002|mayor|all'],
      ['Town Council TOWN OF SOUTH KINGSTOWN', 'RI|census:910003|township-board|all'],
      ['Council-At-Large City of East Providence', 'RI|census:910004|city-council|all'],
      [
        'Non-Partisan Town Council At-Large Town of Cumberland',
        'RI|census:910005|township-board|all',
      ],
    ] as const)
      expect(place(officeText)).toMatchObject({ key, label: null });
  });
  it('excludes wards, truncated names and offices needing a separate title check', () => {
    for (const title of [
      'Council Providence Ward 1',
      'Town Council Cumberland District 1',
      'Non-Partisan City Council - At Large City of Central Fal',
      'Town Council TOWN OF NEW SHOREHAM',
      'Town Council Town of Portsmouth',
      'Representative in General Assembly District 1',
      'Mayor City of North Providence',
      'Mayor City of Providence Ward 1',
    ])
      expect(place(title)).toHaveProperty('reason');
    expect(place('Mayor City of Providence', 'medsl')).toMatchObject({ reason: 'no_rule' });
    expect(
      place('Mayor City of Providence', 'ri-boe-results', [
        ...units,
        unit('census:910008', 'city', 'Providence city'),
      ]),
    ).toMatchObject({ reason: 'unit_ambiguous' });
  });
});
