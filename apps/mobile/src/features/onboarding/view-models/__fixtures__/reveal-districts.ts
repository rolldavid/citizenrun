import type { Level, LocationResult, ViewerDistrict } from '@citizenrun/shared';

import { fixtureMe } from '@/lib/view-models/__fixtures__/common';

// SCR-onboarding-reveal's districts. Every name is a fixture name; the boxes are geometry only.

/** The centre of every fixture box, in EPSG:3857 metres. */
const CENTRE: readonly [number, number] = [-8_783_000, 4_300_000];

/** A square outline around the fixture centre whose half side grows with i, so every area differs. */
export function fixtureOutline(i: number): NonNullable<ViewerDistrict['outline']> {
  const half = Math.round(500 * 2 ** (i / 2));
  return {
    svg: 'M0 0 L1000 0 L1000 1000 L0 1000 Z',
    bbox: [CENTRE[0] - half, CENTRE[1] - half, CENTRE[0] + half, CENTRE[1] + half],
  };
}

function districtId(n: number): string {
  return `01890000-0000-7000-8000-${String(300 + n).padStart(12, '0')}`;
}

const NAMES: readonly (readonly [string, Level])[] = [
  ['Fixture City Ward 3', 'local'],
  ['Fixture City', 'local'],
  ['Fixture School District', 'special'],
  ['Fixture Water District', 'special'],
  ['Fixture Soil District', 'special'],
  ['Fixture Township', 'local'],
  ['Fixture County', 'county'],
  ['Fixture County District 2', 'county'],
  ['Fixture Judicial District', 'state'],
  ['Fixture State House District 30', 'state'],
  ['Fixture State Senate District 22', 'state'],
  ['Fixture State', 'state'],
  ['Fixture Congressional District 4', 'federal'],
  ['Fixture Prosecutorial District', 'state'],
];

/** Fourteen exact districts, each with an outline of its own size. */
export const FIXTURE_REVEAL_DISTRICTS: readonly ViewerDistrict[] = NAMES.map(
  ([name, level], i) => ({
    district: { id: districtId(i), tileId: 300 + i, name, level, geometryQuality: 'exact' },
    approximate: false,
    outline: fixtureOutline(i),
    labelPoint: null,
  }),
);

/** Two districts matched only through the county: never drawn, named in one line. */
export const FIXTURE_REVEAL_APPROXIMATE: readonly ViewerDistrict[] = [
  {
    district: {
      id: districtId(20),
      tileId: 320,
      name: 'Fixture Fire District',
      level: 'special',
      geometryQuality: 'county_approx',
    },
    approximate: true,
    outline: null,
    labelPoint: null,
  },
  {
    district: {
      id: districtId(21),
      tileId: 321,
      name: 'Fixture Library District',
      level: 'special',
      geometryQuality: 'county_approx',
    },
    approximate: true,
    outline: null,
    labelPoint: null,
  },
];

/** A matched E-ME-13 answer for these districts; the counts are the fixture's, as the API's would be. */
export function fixtureLocationResult(
  districts: readonly ViewerDistrict[],
  officeCount: number,
  precision: 'exact' | 'approx',
): LocationResult {
  const exactDistrictCount = districts.filter(
    (item) => item.district.geometryQuality === 'exact' && !item.approximate,
  ).length;
  return {
    outcome: 'matched',
    territory: null,
    districts: [...districts],
    exactDistrictCount,
    officeCount,
    me: fixtureMe({
      location: {
        isSet: true,
        precision,
        districtCount: exactDistrictCount,
        bbox: null,
        placeName: 'Fixture City',
        officeCount,
        needsConfirmation: false,
      },
    }),
  };
}
