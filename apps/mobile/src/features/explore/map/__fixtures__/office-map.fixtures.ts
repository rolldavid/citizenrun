// MAP-office-map: the fixtures of the office map's component tests. Fixture values only; no entry
// describes a real place, district or office.
import { ISSUE_IDS, MAP_LEGEND } from '@citizenrun/shared';
import type { Coverage, Issue, MapMeta, OfficeType } from '@citizenrun/shared';

import type { OfficeMapProps } from '../office-map.types';
import type { MapFilter } from '../match-count';
import { NO_FILTER } from './layer-states.fixtures';
import {
  FIXTURE_FILTER_KEYS,
  FIXTURE_OFFICE_TYPES as FIXTURE_GLYPH_TYPES,
} from './tile-properties.fixtures';

const FIXTURE_TILE_VERSION = 't0abcdef0001';
const FIXTURE_TILES = `http://api.test/tiles/${FIXTURE_TILE_VERSION}`;

/**
 * E-TILE-05 of a tile version made before the levels: the six sources in the order the API lists
 * them, not the order the surface takes, and neither a base style without names nor filter keys.
 */
export const FIXTURE_MAP_META_OLD: MapMeta = {
  tileVersion: FIXTURE_TILE_VERSION,
  styles: {
    light: 'http://api.test/map/style-light.json',
    dark: 'http://api.test/map/style-dark.json',
  },
  sources: [
    {
      id: 'cr-offices',
      layer: 'offices',
      level: null,
      minzoom: 3,
      maxzoom: 14,
      tiles: `${FIXTURE_TILES}/offices/{z}/{x}/{y}.mvt`,
    },
    {
      id: 'cr-districts-federal',
      layer: 'districts',
      level: 'federal',
      minzoom: 3,
      maxzoom: 12,
      tiles: `${FIXTURE_TILES}/districts/federal/{z}/{x}/{y}.mvt`,
    },
    {
      id: 'cr-districts-state',
      layer: 'districts',
      level: 'state',
      minzoom: 5,
      maxzoom: 12,
      tiles: `${FIXTURE_TILES}/districts/state/{z}/{x}/{y}.mvt`,
    },
    {
      id: 'cr-districts-county',
      layer: 'districts',
      level: 'county',
      minzoom: 5,
      maxzoom: 12,
      tiles: `${FIXTURE_TILES}/districts/county/{z}/{x}/{y}.mvt`,
    },
    {
      id: 'cr-districts-local',
      layer: 'districts',
      level: 'local',
      minzoom: 8,
      maxzoom: 12,
      tiles: `${FIXTURE_TILES}/districts/local/{z}/{x}/{y}.mvt`,
    },
    {
      id: 'cr-mask',
      layer: 'mask',
      level: null,
      minzoom: 3,
      maxzoom: 10,
      tiles: `${FIXTURE_TILES}/mask/{z}/{x}/{y}.mvt`,
    },
  ],
  clusterBelowZoom: 13,
  legend: {
    opportunity: [...MAP_LEGEND.opportunity],
    ease: [...MAP_LEGEND.ease],
    payBandsCents: [...MAP_LEGEND.payBandsCents],
    deadlineDays: [...MAP_LEGEND.deadlineDays],
  },
};

/** E-TILE-05 as a fixture: the nine sources, the base styles without place names and the filter keys. */
export const FIXTURE_MAP_META: MapMeta = {
  ...FIXTURE_MAP_META_OLD,
  baseStyles: {
    light: 'http://api.test/map/base-light.json',
    dark: 'http://api.test/map/base-dark.json',
  },
  sources: [
    ...FIXTURE_MAP_META_OLD.sources,
    {
      id: 'cr-districts-special',
      layer: 'districts',
      level: 'special',
      minzoom: 9,
      maxzoom: 12,
      tiles: `${FIXTURE_TILES}/districts/special/{z}/{x}/{y}.mvt`,
    },
    {
      id: 'cr-precincts',
      layer: 'precincts',
      level: null,
      minzoom: 12,
      maxzoom: 12,
      tiles: `${FIXTURE_TILES}/precincts/{z}/{x}/{y}.mvt`,
    },
    {
      id: 'cr-labels',
      layer: 'labels',
      level: null,
      minzoom: 3,
      maxzoom: 13,
      tiles: `${FIXTURE_TILES}/labels/{z}/{x}/{y}.mvt`,
    },
  ],
  filterKeys: {
    issues: [...FIXTURE_FILTER_KEYS.issues],
    profiles: [...FIXTURE_FILTER_KEYS.profiles],
    days: [...FIXTURE_FILTER_KEYS.days],
    open: [...FIXTURE_FILTER_KEYS.open],
    votes: [...FIXTURE_FILTER_KEYS.votes],
  },
};

export const FIXTURE_COVERAGE_ONE: Coverage = { states: ['ZZ'], areas: ['lower48'] };
export const FIXTURE_COVERAGE_TWO: Coverage = { states: ['ZZ'], areas: ['lower48', 'hawaii'] };

export const FIXTURE_ISSUES: readonly Issue[] = ISSUE_IDS.map((id, index) => ({
  id,
  name: `Fixture issue ${String(index + 1)}`,
  icon: id,
  sort: index + 1,
}));

export const FIXTURE_OFFICE_TYPES: readonly OfficeType[] = FIXTURE_GLYPH_TYPES.map(
  (type, index) => ({
    id: type.id,
    name: `Fixture office type ${String(index + 1)}`,
    level: type.level,
    illustration: type.illustration,
    electorate: 'public',
  }),
);

function nothing(): void {
  // A callback no test reads.
}

/** The filter with one level chosen and nothing else; null is All. */
export function levelFilter(level: MapFilter['level']): MapFilter {
  return { ...NO_FILTER, level };
}

/** OfficeMap's props for a map on All with nothing selected; a test overrides what it reads. */
export function officeMapProps(overrides?: Partial<OfficeMapProps>): OfficeMapProps {
  return {
    meta: FIXTURE_MAP_META,
    coverage: FIXTURE_COVERAGE_ONE,
    officeTypes: FIXTURE_OFFICE_TYPES,
    homeBounds: null,
    sessionViewport: null,
    filter: NO_FILTER,
    impactFilterSet: false,
    myIssuesSet: false,
    wide: null,
    selection: null,
    highlight: null,
    cameraRequest: null,
    insets: { top: 0, right: 0, bottom: 0, left: 0 },
    isOffline: false,
    firstOpenSequence: false,
    testID: 'explore.map',
    onLevelChange: nothing,
    onSelectionChange: nothing,
    onNearMe: nothing,
    onViewportChange: nothing,
    onCameraRequestEnd: nothing,
    onStateChange: nothing,
    onRetry: nothing,
    ...overrides,
  };
}
