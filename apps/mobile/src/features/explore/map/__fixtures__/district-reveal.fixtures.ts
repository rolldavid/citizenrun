// MAP-district-reveal: the fixtures of the reveal's tests. Fixture values only; no entry describes
// a real place or district. Each outline is a hand-written rectangle in the units of its own box.
import type { MapViewerDistrict } from '../office-map.types';

/** A 20 km square: the smallest of the three. */
export const FIXTURE_REVEAL_CITY: MapViewerDistrict = {
  districtId: 'd_fixture_reveal_city',
  tileId: 201,
  name: 'Fixture City',
  level: 'local',
  exact: true,
  outline: {
    svg: 'M0 0 L1000 0 L1000 1000 L0 1000 Z',
    bbox: [-8_910_000, 4_225_000, -8_890_000, 4_245_000],
  },
  labelPoint: null,
};

/** 40 km by 30 km, around the city. */
export const FIXTURE_REVEAL_SCHOOL_DISTRICT: MapViewerDistrict = {
  districtId: 'd_fixture_reveal_school_district',
  tileId: 202,
  name: 'Fixture School District',
  level: 'special',
  exact: true,
  outline: {
    svg: 'M0 0 L1000 0 L1000 750 L0 750 Z',
    bbox: [-8_920_000, 4_215_000, -8_880_000, 4_245_000],
  },
  labelPoint: null,
};

/** A 60 km square: the largest, around both. */
export const FIXTURE_REVEAL_COUNTY: MapViewerDistrict = {
  districtId: 'd_fixture_reveal_county',
  tileId: 203,
  name: 'Fixture County',
  level: 'county',
  exact: true,
  outline: {
    svg: 'M0 0 L1000 0 L1000 1000 L0 1000 Z',
    bbox: [-8_930_000, 4_200_000, -8_870_000, 4_260_000],
  },
  labelPoint: null,
};

/** A district the person may live in: it has a shape and is never drawn as theirs. */
export const FIXTURE_REVEAL_APPROXIMATE: MapViewerDistrict = {
  districtId: 'd_fixture_reveal_approximate',
  tileId: 204,
  name: 'Fixture Water District',
  level: 'special',
  exact: false,
  outline: {
    svg: 'M0 0 L1000 0 L1000 500 L0 500 Z',
    bbox: [-8_905_000, 4_230_000, -8_895_000, 4_235_000],
  },
  labelPoint: null,
};

/** An exact district with no outline: it has a row and no drawing. */
export const FIXTURE_REVEAL_NO_OUTLINE: MapViewerDistrict = {
  districtId: 'd_fixture_reveal_no_outline',
  tileId: 205,
  name: 'Fixture Fire District',
  level: 'special',
  exact: true,
  outline: null,
  labelPoint: null,
};

/** The three drawn districts as a caller holds them, in no order. */
export const FIXTURE_REVEAL_DISTRICTS: readonly MapViewerDistrict[] = [
  FIXTURE_REVEAL_COUNTY,
  FIXTURE_REVEAL_CITY,
  FIXTURE_REVEAL_SCHOOL_DISTRICT,
];

/** The same three in reveal order, smallest first: what the map is given. */
export const FIXTURE_REVEAL_ORDER: readonly MapViewerDistrict[] = [
  FIXTURE_REVEAL_CITY,
  FIXTURE_REVEAL_SCHOOL_DISTRICT,
  FIXTURE_REVEAL_COUNTY,
];
