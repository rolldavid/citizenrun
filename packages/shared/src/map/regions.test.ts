import { describe, expect, it } from 'vitest';
import { COVERAGE_AREAS, CoverageSchema } from '../schemas/civic.ts';
import {
  ALASKA_MAX_CLAMPED,
  LOWER48_STATES,
  REGIONS,
  REGION_ORDER,
  areaOfState,
  coverageAreas,
  coveredRegions,
  maskStatesFor,
  mercatorBoundsToLngLat,
  regionOf,
  splitAtAntimeridian,
} from './regions.ts';
import type { LngLatBounds, MapArea } from './regions.ts';
import { lngLatToMercator } from './tile-math.ts';

const LOWER48 = [
  'AL',
  'AR',
  'AZ',
  'CA',
  'CO',
  'CT',
  'DC',
  'DE',
  'FL',
  'GA',
  'IA',
  'ID',
  'IL',
  'IN',
  'KS',
  'KY',
  'LA',
  'MA',
  'MD',
  'ME',
  'MI',
  'MN',
  'MO',
  'MS',
  'MT',
  'NC',
  'ND',
  'NE',
  'NH',
  'NJ',
  'NM',
  'NV',
  'NY',
  'OH',
  'OK',
  'OR',
  'PA',
  'RI',
  'SC',
  'SD',
  'TN',
  'TX',
  'UT',
  'VA',
  'VT',
  'WA',
  'WI',
  'WV',
  'WY',
];

function inside(inner: LngLatBounds, outer: LngLatBounds): boolean {
  return (
    inner[0] >= outer[0] && inner[1] >= outer[1] && inner[2] <= outer[2] && inner[3] <= outer[3]
  );
}

describe('regions', () => {
  it('regionOf names the area of each place', () => {
    const places: [string, number, number, MapArea][] = [
      ['Raleigh', 35.7796, -78.6382, 'lower48'],
      ['Anchorage', 61.2181, -149.9003, 'alaska'],
      ['Adak', 51.88, -176.6581, 'alaska'],
      ['Honolulu', 21.3069, -157.8583, 'hawaii'],
      ['San Juan', 18.4655, -66.1057, 'puerto_rico'],
      ['Charlotte Amalie', 18.3419, -64.9307, 'us_virgin_islands'],
      ['Hagatna', 13.4757, 144.7489, 'guam'],
      ['Saipan', 15.185, 145.7467, 'northern_mariana_islands'],
      ['Pago Pago', -14.2756, -170.702, 'american_samoa'],
    ];
    for (const [name, lat, lng, area] of places) {
      expect(regionOf([lng, lat]), name).toBe(area);
    }
  });

  it('Toronto and Tijuana are in the lower 48 box', () => {
    expect(regionOf([-79.3832, 43.6532])).toBe('lower48');
    expect(regionOf([-117.0382, 32.5149])).toBe('lower48');
  });

  it('a point in the mid Atlantic has no region', () => {
    expect(regionOf([-40.0, 30.0])).toBeNull();
  });

  it('Attu is in Alaska', () => {
    expect(regionOf([172.9, 52.9])).toBe('alaska');
  });

  it('box edges are inside', () => {
    expect(regionOf([-124.9, 49.4])).toBe('lower48');
    expect(regionOf([-60.5, 52.5])).toBe('lower48');
    expect(regionOf([172.0, 50.5])).toBe('alaska');
  });

  it('every fit lies inside its max', () => {
    for (const area of REGION_ORDER) {
      expect(inside(REGIONS[area].fit, REGIONS[area].max), area).toBe(true);
    }
  });

  it('mercatorBoundsToLngLat round-trips the District of Columbia', () => {
    const dc: LngLatBounds = [-77.1198, 38.7916, -76.9094, 38.9955];
    const [minX, minY] = lngLatToMercator([dc[0], dc[1]]);
    const [maxX, maxY] = lngLatToMercator([dc[2], dc[3]]);
    const back = mercatorBoundsToLngLat([minX, minY, maxX, maxY]);
    back.forEach((value, index) => {
      expect(value).toBeCloseTo(dc[index] ?? Number.NaN, 4);
    });
  });

  it("REGION_ORDER is the table's order", () => {
    expect(REGION_ORDER).toEqual([
      'lower48',
      'alaska',
      'hawaii',
      'puerto_rico',
      'us_virgin_islands',
      'guam',
      'northern_mariana_islands',
      'american_samoa',
    ]);
    expect([...REGION_ORDER].sort()).toEqual([...COVERAGE_AREAS].sort());
  });

  it("the boxes are the MAP-regions table's", () => {
    expect(REGIONS).toEqual({
      lower48: {
        fit: [-124.9, 24.4, -66.9, 49.4],
        max: [-131.0, 20.5, -60.5, 52.5],
        timeZone: 'America/New_York',
      },
      alaska: {
        fit: [-169.0, 53.5, -129.5, 71.5],
        max: [-188.0, 50.5, -128.0, 72.5],
        timeZone: 'America/Anchorage',
      },
      hawaii: {
        fit: [-160.4, 18.8, -154.7, 22.4],
        max: [-162.5, 17.5, -152.5, 23.8],
        timeZone: 'Pacific/Honolulu',
      },
      puerto_rico: {
        fit: [-67.4, 17.85, -65.2, 18.55],
        max: [-68.3, 17.4, -64.9, 18.9],
        timeZone: 'America/Puerto_Rico',
      },
      us_virgin_islands: {
        fit: [-65.1, 17.65, -64.55, 18.42],
        max: [-65.5, 17.3, -64.2, 18.8],
        timeZone: 'America/Puerto_Rico',
      },
      guam: {
        fit: [144.6, 13.2, 145.0, 13.7],
        max: [144.2, 12.9, 145.4, 14.0],
        timeZone: 'Pacific/Guam',
      },
      northern_mariana_islands: {
        fit: [145.1, 14.05, 145.9, 15.35],
        max: [144.5, 13.8, 146.5, 20.7],
        timeZone: 'Pacific/Guam',
      },
      american_samoa: {
        fit: [-170.9, -14.42, -169.38, -14.12],
        max: [-171.3, -14.8, -168.0, -10.9],
        timeZone: 'Pacific/Pago_Pago',
      },
    });
  });

  it('ALASKA_MAX_CLAMPED', () => {
    expect(ALASKA_MAX_CLAMPED).toEqual([-180.0, 50.5, -128.0, 72.5]);
  });

  it('every one of the 56 state_rules codes has an area', () => {
    expect(LOWER48_STATES).toEqual(LOWER48);
    expect(LOWER48_STATES).toHaveLength(49);
    for (const state of LOWER48) {
      expect(areaOfState(state), state).toBe('lower48');
    }
    expect(areaOfState('AK')).toBe('alaska');
    expect(areaOfState('HI')).toBe('hawaii');
    expect(areaOfState('PR')).toBe('puerto_rico');
    expect(areaOfState('VI')).toBe('us_virgin_islands');
    expect(areaOfState('GU')).toBe('guam');
    expect(areaOfState('MP')).toBe('northern_mariana_islands');
    expect(areaOfState('AS')).toBe('american_samoa');
    expect(areaOfState('ZZ')).toBeNull();
    expect(areaOfState('nc')).toBeNull();
  });

  it('coverage areas', () => {
    expect(coverageAreas(['NC', 'WA'])).toEqual(['lower48']);
    expect(coverageAreas(['PR', 'NC', 'AK'])).toEqual(['lower48', 'alaska', 'puerto_rico']);
    expect(coverageAreas(['ZZ'])).toEqual([]);
    expect(coverageAreas([])).toEqual([]);
  });

  it("covered regions come in the Jump list's order", () => {
    expect(coveredRegions(['american_samoa', 'guam', 'lower48'])).toEqual([
      'lower48',
      'guam',
      'american_samoa',
    ]);
    expect(coveredRegions([])).toEqual([]);
  });

  it('mask states', () => {
    expect(maskStatesFor(['lower48'])).toEqual(LOWER48);
    expect(maskStatesFor(['alaska', 'guam'])).toEqual(['AK', 'GU']);
    expect(maskStatesFor(['hawaii', 'lower48', 'alaska'])).toEqual(['AK', 'HI', ...LOWER48].sort());
    expect(maskStatesFor([])).toEqual([]);
  });

  it("Alaska's max splits at the antimeridian", () => {
    expect(splitAtAntimeridian(REGIONS.alaska.max)).toEqual([
      [172, 50.5, 180, 72.5],
      [-180, 50.5, -128, 72.5],
    ]);
    expect(splitAtAntimeridian(REGIONS.hawaii.max)).toEqual([[-162.5, 17.5, -152.5, 23.8]]);
  });

  it('a coverage built from these rules parses as Coverage', () => {
    const states = ['AK', 'NC', 'WA'];
    expect(CoverageSchema.parse({ states, areas: coverageAreas(states) })).toEqual({
      states,
      areas: ['lower48', 'alaska'],
    });
    expect(CoverageSchema.parse({ states: [], areas: [] })).toEqual({ states: [], areas: [] });
    expect(CoverageSchema.safeParse({ states: ['nc'], areas: [] }).success).toBe(false);
    expect(CoverageSchema.safeParse({ states: [], areas: ['canada'] }).success).toBe(false);
    expect(CoverageSchema.safeParse({ states: [] }).success).toBe(false);
  });
});
