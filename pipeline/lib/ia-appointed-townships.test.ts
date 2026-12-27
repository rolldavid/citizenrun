import { describe, expect, it } from 'vitest';
import { BDistrictSchema } from '@citizenrun/shared';
import { loadIowaAppointedTownships } from './data-files.ts';
import {
  iowaAppointedTownshipCount,
  isIowaAppointedTownship,
  normalizeIowaTownshipName,
} from './ia-appointed-townships.ts';
import { timezoneRegister } from './timezones.ts';
import { iowaTownshipCousubs } from '../stages/base/joins.ts';
import { cousubTownshipJurisdictionRow } from '../stages/base/jurisdictions.ts';
import { planUnits } from '../stages/expand/units.ts';

describe('Iowa appointed townships and TIGER COUSUB units', () => {
  it('loads all 157 appointed townships across 13 counties from data/ia-appointed-townships.yaml', async () => {
    const file = await loadIowaAppointedTownships();
    expect(file).not.toBeNull();
    expect(file?.counties).toHaveLength(13);
    expect(iowaAppointedTownshipCount()).toBe(157);
  });

  it('normalizes township suffixes and Mt./St. abbreviations accurately within each county', () => {
    expect(normalizeIowaTownshipName('Mt. Vernon')).toBe('mount vernon');
    expect(normalizeIowaTownshipName('Mount Vernon township')).toBe('mount vernon');
    expect(normalizeIowaTownshipName('Mt. Valley Twp.')).toBe('mount valley');
    expect(normalizeIowaTownshipName('Sumner No. 2 Township')).toBe('sumner no 2');

    // Appointed townships (Iowa Code § 39.22(1))
    expect(isIowaAppointedTownship('19001', 'Eureka township')).toBe(true);
    expect(isIowaAppointedTownship('19033', 'Mount Vernon township')).toBe(true);
    expect(isIowaAppointedTownship('19189', 'Mount Valley township')).toBe(true);
    expect(isIowaAppointedTownship('19155', 'Waveland township')).toBe(true);

    // Elected townships in the same counties must NOT be marked appointed
    expect(isIowaAppointedTownship('19001', 'Richland township')).toBe(false);
    expect(isIowaAppointedTownship('19001', 'Washington township')).toBe(false);
    expect(isIowaAppointedTownship('19033', 'Clear Lake township')).toBe(false);
    expect(isIowaAppointedTownship('19155', 'Lewis township')).toBe(false);

    // Same-name township in an elected county must NOT inherit another county's appointed flag
    expect(isIowaAppointedTownship('19013', 'Lincoln township')).toBe(false);
    expect(isIowaAppointedTownship('19001', 'Lincoln township')).toBe(true);
  });

  it('selects only Iowa civil townships from TIGER COUSUB and plans them with countyGeoid', () => {
    const cousubs = [
      { geoid: '1900166810', namelsad: 'Richland township' },
      { geoid: '1900125950', namelsad: 'Eureka township' },
      { geoid: '1915321000', namelsad: 'Des Moines city' },
      { geoid: '1900100000', namelsad: 'County subdivisions not defined' },
    ];
    expect(iowaTownshipCousubs('IA', cousubs, new Map())).toEqual([
      { geoid: '1900166810', namelsad: 'Richland township' },
      { geoid: '1900125950', namelsad: 'Eureka township' },
    ]);
    expect(iowaTownshipCousubs('MN', cousubs, new Map())).toEqual([]);

    const reg = timezoneRegister([
      {
        state: 'IA',
        default: 'America/Chicago',
        county_overrides: [],
        source_url: 'https://www.iana.org/time-zones',
        quote: 'Central Time',
        citation: 'IANA tzdb',
      },
    ]);
    const checkedAt = '2026-12-26T00:00:00.000Z';
    const jurisdiction = cousubTownshipJurisdictionRow({
      state: 'IA',
      geoid: '1900166810',
      name: 'Richland township',
      population: null,
      register: reg,
      label: [-94.5, 41.3],
      checkedAt,
    });
    expect(jurisdiction).toMatchObject({
      source_key: 'tiger:cousub:1900166810',
      kind: 'township',
      name: 'Richland township',
      state: 'IA',
      census_id: null,
      census_active: null,
      timezone: 'America/Chicago',
    });

    const district = BDistrictSchema.parse({
      source_key: 'tiger:cousub:1900166810',
      jurisdiction_key: 'tiger:cousub:1900166810',
      name: 'Richland township',
      level: 'local',
      geometry_quality: 'exact',
      geom_hash: '0'.repeat(64),
      population: 210,
      population_18: 165,
      lean: null,
      lean_basis: null,
      field_meta: {},
    });
    const planned = planUnits('IA', [jurisdiction], [district], [], new Map());
    expect(planned.withoutDistrict).toBe(0);
    expect(planned.units).toEqual([
      {
        key: 'tiger:cousub:1900166810',
        kind: 'township',
        name: 'Richland township',
        population: null,
        censusActive: null,
        timezone: 'America/Chicago',
        unitTypeCode: null,
        functionName: null,
        schoolLevel: null,
        countyGeoid: '19001',
        placeGeoid: null,
        ownDistrictKey: 'tiger:cousub:1900166810',
        exactViaKeys: ['tiger:cousub:1900166810'],
      },
    ]);
  });
});
