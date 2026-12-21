import { describe, expect, it } from 'vitest';
import { countyLeads, inventoryReach } from './office-reach.ts';

const site = {
  state: 'MN',
  site_key: 'county',
  also: ['governing_body:county', 'governing_body:city', 'city'],
  pages: [{ url: 'https://example.test/board', page_kind: 'roster' as const }],
};
const due = new Set(['city', 'town', 'district', 'missing']);
const info = inventoryReach('MN', due, [site]);
const places = new Map([
  ['county', { state: 'MN', kind: 'county', census_id: '111111' }],
  ['town', { state: 'MN', kind: 'township', census_id: '222222' }],
  ['district', { state: 'MN', kind: 'school_district', census_id: '333333' }],
  ['missing', { state: 'MN', kind: 'city', census_id: null }],
]);
const areas = new Map([
  ['MN:111111', '27001'],
  ['MN:222222', '27001'],
  ['MN:333333', '27001'],
]);
const reach = new Map([['MN', info]]);

describe('jurisdictions with upcoming filing deadlines', () => {
  it('counts a merged site once and keeps shared roster flags separate from coverage', () => {
    expect(info.missing).toEqual(['town', 'district', 'missing']);
    expect(info.roster).toBe(1);
    expect(info.bodies).toBe(1);
    expect(inventoryReach('MN', due, [{ ...site, pages: [] }]).roster).toBe(0);
    expect(() => inventoryReach('MO', due, [site])).toThrow(/scope/);
  });
  it('finds a county directory lead without changing the site gap or adding an office', () => {
    expect(countyLeads(places, reach, areas)).toEqual([['27001', 2]]);
    expect(countyLeads(places, reach, new Map([...areas, ['MN:222222', null]]))).toEqual([
      ['27001', 1],
    ]);
    expect(info.missing).toHaveLength(3);
    expect(countyLeads(places, new Map([['MN', inventoryReach('MN', due, [])]]), areas)).toEqual(
      [],
    );
  });
  it('excludes ambiguous counties and same numbers in another state', () => {
    const other = { state: 'MN', kind: 'county', census_id: '444444' };
    expect(
      countyLeads(
        new Map([...places, ['another', other]]),
        reach,
        new Map([...areas, ['MN:444444', '27001']]),
      ),
    ).toEqual([]);
    expect(
      countyLeads(
        places,
        reach,
        new Map([
          ['MO:111111', '29001'],
          ['MO:222222', '29001'],
        ]),
      ),
    ).toEqual([]);
  });
});
