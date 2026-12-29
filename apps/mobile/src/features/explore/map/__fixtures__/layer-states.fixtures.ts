// MAP-parity: the layer states of the layer tests (TEST-map-style-parity) and the fixture deps.
import { MAP_SOURCE_IDS, mapThemeTokens } from '@citizenrun/shared';

import type { ThemeName } from '@/ui/tokens';

import { pictureOf } from '../layer-ids';
import type { MapLayerDeps, MapLayerState, MapLevel } from '../layers';
import { mapLevelTokens } from '../level-tokens';
import { buildMatchCount } from '../match-count';
import type { MapFilter, MatchCount } from '../match-count';
import {
  FIXTURE_FILTER_KEYS,
  FIXTURE_OFFICE_TYPES,
  FIXTURE_SPRITE_NAMES,
  FIXTURE_TODAY,
} from './tile-properties.fixtures';

export const NO_FILTER: MapFilter = {
  issueId: null,
  level: null,
  minPayCents: null,
  fitsDayJob: false,
  maxHours: null,
  minEase: null,
  deadlineWithin: null,
  openSeat: false,
  voteWithin: null,
};
/** One issue chip and a pay floor: the profiles that pass are summed. */
export const RENT_PAID: MapFilter = {
  ...NO_FILTER,
  issueId: 'rent-housing',
  minPayCents: 4_000_000,
};

export function fixtureMatch(filter: MapFilter): MatchCount {
  return buildMatchCount(filter, FIXTURE_FILTER_KEYS, FIXTURE_TODAY);
}

/** The map of one level, or with null of All, before a filter narrows it: a tile version with no keys. */
function levelState(level: MapLevel | null): MapLayerState {
  const off = { visible: false, shown: false };
  const on = { visible: true, shown: true };
  return {
    levels: {
      all: pictureOf(level) === 'all' ? on : off,
      federal: level === 'federal' ? on : off,
      state: level === 'state' ? on : off,
      county: level === 'county' ? on : off,
      local: level === 'local' ? on : off,
      special: level === 'special' ? on : off,
    },
    chosen: level,
    match: fixtureMatch(NO_FILTER),
    issueId: null,
    selectedDistrict: null,
    selectedPlaceTileId: null,
    today: FIXTURE_TODAY,
    pinsShown: true,
    pulse: 'high',
    reducedMotion: false,
  };
}

function onLocal(change: Partial<MapLayerState>): MapLayerState {
  return { ...levelState('local'), ...change };
}

export const LAYER_TEST_STATES: readonly { name: string; state: MapLayerState }[] = [
  { name: 'all', state: levelState(null) },
  {
    name: 'all-selected',
    state: { ...levelState(null), selectedDistrict: { source: 'county', districtId: 'fixture-district-101' } },
  },
  {
    // A chosen state: what lies in it leads, and its number was pressed a moment ago.
    name: 'state-opening',
    state: {
      ...levelState(null),
      selectedDistrict: { source: 'state', districtId: 'fixture-district-9', state: 'ZZ' },
      openingDistrictId: 'fixture-district-9',
    },
  },
  {
    // The level as the map draws it: its tiles hold the keys, and only its offices are counted.
    name: 'county-narrowed',
    state: { ...levelState('county'), match: fixtureMatch({ ...NO_FILTER, level: 'county' }) },
  },
  { name: 'federal', state: levelState('federal') },
  { name: 'state', state: levelState('state') },
  { name: 'county', state: levelState('county') },
  { name: 'local', state: levelState('local') },
  { name: 'special', state: levelState('special') },
  { name: 'filtered', state: onLocal({ match: fixtureMatch(RENT_PAID), issueId: 'rent-housing' }) },
  {
    name: 'district-selected',
    state: onLocal({ selectedDistrict: { source: 'county', districtId: 'fixture-district-101' } }),
  },
  {
    name: 'precinct-selected',
    state: onLocal({ selectedDistrict: { source: 'precinct', districtId: 'fixture-district-202' } }),
  },
  { name: 'place-selected', state: onLocal({ selectedPlaceTileId: 1030 }) },
  { name: 'pins-hidden', state: onLocal({ pinsShown: false }) },
  { name: 'pulse-low', state: onLocal({ pulse: 'low' }) },
  {
    // The whole country on a map too small for its numbers.
    name: 'country',
    state: { ...levelState(null), country: { lit: [], held: false } },
  },
  {
    name: 'country-pressed',
    state: { ...levelState(null), country: { lit: ['CA', 'NV'], held: true } },
  },
  { name: 'reduced-motion', state: onLocal({ reducedMotion: true }) },
];

/** The layer module's deps for one theme; 13 is a fixture value of MapMeta.clusterBelowZoom. */
export function fixtureDeps(theme: ThemeName, hover: boolean): MapLayerDeps {
  return {
    tokens: mapThemeTokens(theme),
    levels: mapLevelTokens(theme),
    sources: MAP_SOURCE_IDS,
    clusterBelowZoom: 13,
    officeTypes: FIXTURE_OFFICE_TYPES,
    spriteNames: FIXTURE_SPRITE_NAMES,
    strings: { thousandSuffix: 'K' },
    hover,
  };
}
