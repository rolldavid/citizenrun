import { BJurisdictionSchema } from '@citizenrun/shared';
import type { BJurisdiction } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { WaSaoRegisterRow } from '../../sources/wa-sao-contacts.ts';
import type { ExpandUnit } from './units.ts';
import {
  WA_SAO_ENDED_DISTRICTS,
  applyWaEndedJurisdictions,
  findWaSaoEndedUnits,
} from './wa-sao-inactive.ts';

function sampleUnit(key: string, name: string, countyGeoid: string | null = '53061'): ExpandUnit {
  return {
    key,
    name,
    kind: 'special_district',
    ownDistrictKey: `census:${key}`,
    exactViaKeys: [],
    placeGeoid: null,
    countyGeoid,
    population: null,
    timezone: null,
    censusActive: true,
    unitTypeCode: null,
    functionName: null,
    schoolLevel: null,
  };
}

function sampleJurisdiction(key: string, name: string): BJurisdiction {
  return BJurisdictionSchema.parse({
    source_key: key,
    name,
    kind: 'special_district',
    state: 'WA',
    census_id: key.slice('census:'.length),
    parent_key: 'state:WA',
    population: null,
    website: null,
    timezone: 'America/Los_Angeles',
    budget_cents: null,
    budget_year: null,
    census_active: true,
    label_lng: null,
    label_lat: null,
    field_meta: {},
  });
}

describe('WA SAO ended special districts', () => {
  it('contains all 19 verified ended districts and excludes renamed Mukilteo Water District', () => {
    expect(WA_SAO_ENDED_DISTRICTS.size).toBe(19);
    expect(WA_SAO_ENDED_DISTRICTS.has('census:136279')).toBe(true); // Pierce FPD 18
    expect(WA_SAO_ENDED_DISTRICTS.has('census:202785')).toBe(true); // Pierce FPD 21
    expect(WA_SAO_ENDED_DISTRICTS.has('census:159206')).toBe(false); // Mukilteo Water District
  });

  it('drops ended districts with a printed end date and no active row, while keeping renamed Mukilteo active', () => {
    const units: readonly ExpandUnit[] = [
      sampleUnit('census:136279', 'Pierce County Fire Protection District 18', '53053'),
      sampleUnit('census:159206', 'Mukilteo Water District', '53061'),
      sampleUnit('census:999001', 'Dissolved Valley Fire Protection District 9', '53061'),
      sampleUnit('census:999002', 'Active Snohomish Fire Protection District 4', '53061'),
    ];
    const registerRows: readonly WaSaoRegisterRow[] = [
      {
        mcag: '2564',
        common_name: 'Pierce County Fire Protection District 18',
        gov_type: 'Fire Protection District',
        county: 'Pierce',
        status: 'Inactive',
        is_active: false,
        end_date: '2026-01-01',
        governing_body_size: 5,
        governing_body_origin: 'Elected',
        entity_description: 'Merged into Central Pierce Fire and Rescue.',
      },
      // Mukilteo has an ended old row AND an active renamed row -> must stay active!
      {
        mcag: '2200',
        common_name: 'Mukilteo Water District',
        gov_type: 'Water-Sewer District',
        county: 'Snohomish',
        status: 'Inactive',
        is_active: false,
        end_date: '2009-06-30',
        governing_body_size: 3,
        governing_body_origin: 'Elected',
        entity_description: null,
      },
      {
        mcag: '2201',
        common_name: 'Mukilteo Water and Wastewater District',
        gov_type: 'Water-Sewer District',
        county: 'Snohomish',
        status: 'Active',
        is_active: true,
        end_date: null,
        governing_body_size: 3,
        governing_body_origin: 'Elected',
        entity_description: null,
      },
      {
        mcag: '9901',
        common_name: 'Dissolved Valley Fire Protection District 9',
        gov_type: 'Fire Protection District',
        county: 'Snohomish',
        status: 'Dissolved',
        is_active: false,
        end_date: '2025-12-31',
        governing_body_size: 3,
        governing_body_origin: 'Elected',
        entity_description: null,
      },
      {
        mcag: '9902',
        common_name: 'Active Snohomish Fire Protection District 4',
        gov_type: 'Fire Protection District',
        county: 'Snohomish',
        status: 'Active',
        is_active: true,
        end_date: null,
        governing_body_size: 5,
        governing_body_origin: 'Elected',
        entity_description: null,
      },
    ];
    const counties = new Map([
      ['53053', 'Pierce'],
      ['53061', 'Snohomish'],
    ]);

    const ended = findWaSaoEndedUnits(units, registerRows, counties);
    expect([...ended.keys()].sort()).toEqual(['census:136279', 'census:999001']);
    expect(ended.get('census:136279')?.endedOn).toBe('2026-01-01');
    expect(ended.get('census:999001')?.endedOn).toBe('2025-12-31');
    expect(ended.has('census:159206')).toBe(false);
  });

  it('writes ended_on and field_meta.ended_on onto ended jurisdictions without touching Mukilteo', () => {
    const out = applyWaEndedJurisdictions(
      [
        sampleJurisdiction('census:136279', 'Pierce County Fire Protection District 18'),
        sampleJurisdiction('census:159206', 'Mukilteo Water District'),
      ],
      '2026-12-27T00:00:00.000Z',
    );
    const pierce18 = out.find((j) => j.source_key === 'census:136279');
    const mukilteo = out.find((j) => j.source_key === 'census:159206');
    expect(pierce18?.ended_on).toBe('2026-01-01');
    expect(pierce18?.field_meta['ended_on']?.source_url).toBe(
      'https://portal.sao.wa.gov/FIT/api/LocalGovernments',
    );
    expect(mukilteo?.ended_on ?? null).toBeNull();
    expect(mukilteo?.field_meta['ended_on']).toBeUndefined();
  });
});
