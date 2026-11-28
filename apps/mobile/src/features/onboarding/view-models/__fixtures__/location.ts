import type { ViewerDistrict } from '@citizenrun/shared';

import type { OnboardingLocationViewModel } from '../location.types';

/** Five suggestion rows, as the location view-models hand them to the screens: no point on a row. */
export const FIXTURE_SUGGESTIONS: OnboardingLocationViewModel['suggestions']['items'] = [
  { id: 's0', label: '100 Fixture Street, Fixture City, ZZ 00001', kind: 'address' },
  { id: 's1', label: '102 Fixture Street, Fixture City, ZZ 00001', kind: 'address' },
  { id: 's2', label: '104 Fixture Avenue, Fixture City, ZZ 00002', kind: 'address' },
  { id: 's3', label: '1 Fixture Plaza, Fixture Town, ZZ 00003', kind: 'address' },
  { id: 's4', label: '00001, ZZ', kind: 'zip' },
];

/** Three exact districts and one approximate one, with no outlines. */
export const FIXTURE_DISTRICTS: ViewerDistrict[] = [
  {
    district: {
      id: '01890000-0000-7000-8000-0000000000d1',
      tileId: 1,
      name: 'Fixture County',
      level: 'county',
      geometryQuality: 'exact',
    },
    approximate: false,
    outline: null,
    labelPoint: null,
  },
  {
    district: {
      id: '01890000-0000-7000-8000-0000000000d2',
      tileId: 2,
      name: 'Fixture City',
      level: 'local',
      geometryQuality: 'exact',
    },
    approximate: false,
    outline: null,
    labelPoint: null,
  },
  {
    district: {
      id: '01890000-0000-7000-8000-0000000000d3',
      tileId: 3,
      name: 'Fixture School District',
      level: 'special',
      geometryQuality: 'exact',
    },
    approximate: false,
    outline: null,
    labelPoint: null,
  },
  {
    district: {
      id: '01890000-0000-7000-8000-0000000000d4',
      tileId: 4,
      name: 'Fixture Water District',
      level: 'special',
      geometryQuality: 'county_approx',
    },
    approximate: true,
    outline: null,
    labelPoint: null,
  },
];
