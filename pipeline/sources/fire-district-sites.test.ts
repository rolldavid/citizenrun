import { describe, it, expect } from 'vitest';
import { fireDepartments, type FireDepartment } from './fire-district-register.ts';
import { fireDistrictSites } from './fire-district-sites.ts';

const day = '2026-12-21';
const unit = {
  state: 'IL',
  source_key: 'census:124567',
  kind: 'special_district',
  name: 'North River Fire Protection Dist',
  census_active: true,
  website: null,
} as const;
const county = {
  ...unit,
  source_key: 'census:765432',
  name: 'Sample County',
  kind: 'county',
} as const;
const ref = {
  jurisdiction_key: unit.source_key,
  district_key: 'county_approx:' + unit.source_key,
  county_geoid: '17001',
};
const countyRef = {
  jurisdiction_key: county.source_key,
  district_key: 'tiger:county:17001',
  county_geoid: '17001',
};
const units = [unit, county],
  refs = [ref, countyRef];
const row: FireDepartment = [
  'IL',
  '124567',
  '17001',
  '00445',
  'North-River Fire Protection District',
  'SAMPLE',
  'http://www.nrfpd.org',
];
const blocked = () => false;
describe('USFA public fire district leads', () => {
  it('proposes only an HTTPS home address and expires the frozen directory', () => {
    expect(fireDistrictSites('IL', units, refs, day, blocked, [row])).toEqual([
      { unitKey: unit.source_key, site: 'https://www.nrfpd.org/' },
    ]);
    for (const date of ['2026-12-20', '2027-06-01', '2027-02-31'])
      expect(fireDistrictSites('IL', units, refs, date, blocked, [row])).toEqual([]);
    expect(fireDistrictSites('MO', units, refs, day, blocked, [row])).toEqual([]);
  });
  it('requires a unique county, state, special district, PID and unchanged title', () => {
    for (const change of [
      { source_key: 'census:999999' },
      { kind: 'city' as const },
      { census_active: false },
      { name: 'North River Fire Department' },
      { name: 'North River Fire Protection Dist 2' },
      { website: 'https://registered.gov/' },
      { state: 'AZ' },
    ]) {
      expect(
        fireDistrictSites('IL', [{ ...unit, ...change }, county], refs, day, blocked, [row]),
      ).toEqual([]);
    }
    for (const group of [
      [unit],
      [unit, unit, county],
      [unit, { ...county, name: 'East County' }],
      [unit, { ...county, census_active: false }],
    ]) {
      expect(fireDistrictSites('IL', group, refs, day, blocked, [row])).toEqual([]);
    }
    for (const links of [
      [ref],
      [countyRef],
      [...refs, { ...ref, county_geoid: '17003' }],
      [countyRef, { ...ref, district_key: 'county_approx:census:123456' }],
    ]) {
      expect(fireDistrictSites('IL', units, links, day, blocked, [row])).toEqual([]);
    }
    const rival = { ...unit, source_key: 'census:777777' };
    expect(
      fireDistrictSites(
        'IL',
        [...units, rival],
        [
          ...refs,
          {
            ...ref,
            jurisdiction_key: rival.source_key,
            district_key: 'county_approx:' + rival.source_key,
          },
        ],
        day,
        blocked,
        [row],
      ),
    ).toEqual([]);
  });
  it('rejects blocked and shared hosts across www aliases, schemes and states', () => {
    const other: FireDepartment = [
      'MO',
      '888888',
      '29001',
      '00445',
      'Other Fire District',
      'EXAMPLE',
      'https://nrfpd.org/',
    ];
    expect(fireDistrictSites('IL', units, refs, day, blocked, [row, other])).toEqual([]);
    for (const website of [other[6], 'https://water.nrfpd.org/']) {
      const known = { ...county, website };
      expect(fireDistrictSites('IL', [unit, known], refs, day, blocked, [row])).toEqual([]);
    }
    for (const host of ['www.nrfpd.org', 'nrfpd.org'])
      expect(fireDistrictSites('IL', units, refs, day, (h) => h === host, [row])).toEqual([]);
    for (const url of [
      'https://facebook.com',
      'https://boarddocs.com',
      'http://localhost',
      'https://127.0.0.1/',
      'https://user@nrfpd.org',
      'https://nrfpd.org/board',
      'nrfpd.org/?key=0',
      'https://nrfpd.org#contacts',
      'nrfpd.org:443',
    ]) {
      const changed: FireDepartment = [row[0], row[1], row[2], row[3], row[4], row[5], url];
      expect(fireDistrictSites('IL', units, refs, day, blocked, [changed])).toEqual([]);
    }
  });
  it('the reviewed projection is one department, one Census unit and one host per row', () => {
    expect(fireDepartments.length).toBe(139);
    expect(new Set(fireDepartments.map((r) => r[0])).size).toBe(13);
    expect(new Set(fireDepartments.map((r) => r[0] + ':' + r[3])).size).toBe(139);
    expect(new Set(fireDepartments.map((r) => r[1])).size).toBe(139);
    const hosts = new Set<string>();
    for (const [state, pid, geo, , name, countyName] of fireDepartments) {
      const district = { ...unit, state, name, source_key: 'census:' + pid };
      const local = { ...county, state, name: countyName + ' County' };
      const rows = fireDistrictSites(
        state,
        [district, local],
        [
          {
            jurisdiction_key: district.source_key,
            county_geoid: geo,
            district_key: 'county_approx:' + district.source_key,
          },
          {
            jurisdiction_key: local.source_key,
            county_geoid: geo,
            district_key: 'tiger:county:' + geo,
          },
        ],
        day,
        blocked,
      );
      expect(rows).toHaveLength(1);
      for (const r of rows) hosts.add(new URL(r.site).hostname.replace(/^www\./, ''));
    }
    expect(hosts.size).toBe(139);
  });
});
