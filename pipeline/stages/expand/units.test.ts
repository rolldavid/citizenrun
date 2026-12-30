import { describe, expect, it } from 'vitest';
import type { AddedUnitEntry, TxWaterDistrictAlias } from '../../lib/data-files-added-units.ts';
import { mergeAddedUnits, normalizeDistrictCoreName, type ExpandUnit } from './units.ts';

function makeExistingUnit(
  partial: Partial<ExpandUnit> & { key: string; name: string },
): ExpandUnit {
  return {
    kind: 'special_district',
    population: null,
    censusActive: true,
    timezone: 'America/Chicago',
    unitTypeCode: null,
    functionName: 'Water Supply',
    schoolLevel: null,
    countyGeoid: '48121',
    placeGeoid: null,
    ownDistrictKey: `county_approx:${partial.key}`,
    exactViaKeys: ['tiger:county:48121'],
    ...partial,
  };
}

function makeAdded(
  partial: Partial<AddedUnitEntry> & { key: string; name: string },
): AddedUnitEntry {
  return {
    state: 'TX',
    state_register_id: partial.key.split(':')[1] ?? '9999999',
    kind: 'special_district',
    district_type: 'Municipal Utility District',
    county_geoid: '48121',
    county_name: 'Denton County',
    board_size: 5,
    selection: 'elected',
    status_basis: 'state_register_active',
    source_url: 'https://example.invalid/register',
    ...partial,
  };
}

describe('mergeAddedUnits and district core deduplication', () => {
  it('normalizes district kind variants and typos consistently', () => {
    expect(normalizeDistrictCoreName('DENTON COUNTY FWSD 4-A')).toBe(
      normalizeDistrictCoreName('Denton County Fresh Water Supply District No. 4-A'),
    );
    expect(normalizeDistrictCoreName('LAKESIDE WCID 2B')).toBe(
      normalizeDistrictCoreName('Lakeside Water Control and Improvement District 2-B'),
    );
    expect(normalizeDistrictCoreName('CEDAR BAYOU PARK UTLITY DISTRICT')).toBe(
      normalizeDistrictCoreName('Cedar Bayou Park UD'),
    );
  });

  it('adds missing Texas utility and emergency boards while blocking aliased same-board duplicates and management districts', () => {
    const existing: ExpandUnit[] = [
      makeExistingUnit({
        key: 'census:200916',
        name: 'Denton County Fresh Water Supply District No. 4-A',
        countyGeoid: '48121',
      }),
      makeExistingUnit({
        key: 'census:236986',
        name: 'Johnson County FWSD 2',
        countyGeoid: '48251',
      }),
    ];
    const txAliases: TxWaterDistrictAlias[] = [
      {
        state_district_number: '2721844',
        state_register_name: 'DENTON COUNTY FWSD 4-A',
        census_unit_key: 'census:200916',
        census_name: 'Denton County Fresh Water Supply District No. 4-A',
        county_geoid: '48121',
        match_kind: 'same_board',
        notes: null,
      },
      {
        state_district_number: '5090075',
        state_register_name: 'JOHNSON COUNTY MUD 2',
        census_unit_key: null,
        census_name: null,
        county_geoid: '48251',
        match_kind: 'distinct_board',
        notes: null,
      },
    ];
    const candidates: AddedUnitEntry[] = [
      // Duplicate by alias + core name -> skipped
      makeAdded({
        key: 'tx_water:2721844',
        state_register_id: '2721844',
        name: 'DENTON COUNTY FWSD 4-A',
      }),
      // Explicit distinct board with its own state number -> added even though Johnson County FWSD 2 exists
      makeAdded({
        key: 'tx_water:5090075',
        state_register_id: '5090075',
        name: 'JOHNSON COUNTY MUD 2',
        county_geoid: '48251',
        county_name: 'Johnson County',
      }),
      // Management district -> held
      makeAdded({
        key: 'tx_water:3403200',
        state_register_id: '3403200',
        name: 'SAMPLE MUNICIPAL MANAGEMENT DISTRICT',
        district_type: 'Municipal Management District',
        county_geoid: '48201',
      }),
      // Elected emergency services board missing from Census -> added with 5 directors
      makeAdded({
        key: 'tx_esd:103227478',
        state_register_id: '103227478',
        name: 'Harris County Emergency Services District 2',
        district_type: 'Emergency Services District',
        county_geoid: '48201',
        county_name: 'Harris County',
        board_size: 5,
      }),
    ];

    const merged = mergeAddedUnits('TX', existing, candidates, { txAliases });
    expect(merged.added.map((u) => u.key)).toEqual(['tx_water:5090075', 'tx_esd:103227478']);
    expect(merged.skippedDuplicate).toEqual(['tx_water:2721844']);
    expect(merged.skippedHeld).toEqual(['tx_water:3403200']);
    const esd = merged.added.find((u) => u.key === 'tx_esd:103227478');
    expect(esd?.stateRegisterId).toBe('103227478');
    expect(esd?.verifiedBoardSize).toBe(5);
  });

  it('adds missing Colorado numbered sister districts (Legacy 5, 6, 8, 9, 10, 11) and preserves 7-member boards', () => {
    const existing: ExpandUnit[] = [
      makeExistingUnit({
        key: 'census:220001',
        name: 'Legacy Metropolitan District No. 1',
        countyGeoid: '08059',
      }),
      makeExistingUnit({
        key: 'census:220007',
        name: 'Legacy Metropolitan District No. 7',
        countyGeoid: '08059',
      }),
    ];
    const candidates: AddedUnitEntry[] = [
      makeAdded({
        key: 'co_dola:68141',
        state: 'CO',
        state_register_id: '68141',
        name: 'Legacy Metropolitan District No. 5',
        district_type: 'Metropolitan Districts',
        county_geoid: '08059',
        county_name: 'Jefferson County',
        board_size: 5,
      }),
      makeAdded({
        key: 'co_dola:68142',
        state: 'CO',
        state_register_id: '68142',
        name: 'Legacy Metropolitan District No. 6',
        district_type: 'Metropolitan Districts',
        county_geoid: '08059',
        county_name: 'Jefferson County',
        board_size: 7,
        statute: 'C.R.S. 32-1-902.5',
      }),
      // Already exists in Census -> skipped
      makeAdded({
        key: 'co_dola:68143',
        state: 'CO',
        state_register_id: '68143',
        name: 'Legacy Metropolitan District No. 7',
        district_type: 'Metropolitan Districts',
        county_geoid: '08059',
        county_name: 'Jefferson County',
        board_size: 5,
      }),
    ];

    const merged = mergeAddedUnits('CO', existing, candidates);
    expect(merged.added.map((u) => [u.key, u.verifiedBoardSize])).toEqual([
      ['co_dola:68141', 5],
      ['co_dola:68142', 7],
    ]);
    expect(merged.skippedDuplicate).toEqual(['co_dola:68143']);
  });
});
