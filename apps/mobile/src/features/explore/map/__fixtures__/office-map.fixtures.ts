// MAP-office-map: the fixtures of the office map's component tests. Fixture values only; no entry
// describes a real place, district or office.
import { ISSUE_IDS, MAP_LEGEND } from '@citizenrun/shared';
import type { Coverage, Issue, MapMeta, OfficeType } from '@citizenrun/shared';

import type { MapViewerDistrict, OfficeMapProps } from '../office-map.types';
import { FIXTURE_OFFICE_TYPES as FIXTURE_GLYPH_TYPES } from './tile-properties.fixtures';

const FIXTURE_TILE_VERSION = 't0abcdef0001';
const FIXTURE_TILES = `http://api.test/tiles/${FIXTURE_TILE_VERSION}`;

/** E-TILE-05 as a fixture: the six sources in the order the API lists them, not the order the surface takes. */
export const FIXTURE_MAP_META: MapMeta = {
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
    level: 'local',
    illustration: type.illustration,
    electorate: 'public',
  }),
);

/** Two exact local districts drawn as rectangles; the second is the smaller, so it carries the You tag. */
export const FIXTURE_VIEWER_DISTRICTS: readonly MapViewerDistrict[] = [
  {
    districtId: 'd_fixture_city',
    tileId: 101,
    name: 'Fixture City',
    level: 'local',
    exact: true,
    outline: {
      svg: 'M0 0 L1000 0 L1000 1000 L0 1000 Z',
      bbox: [-8_910_000, 4_225_000, -8_890_000, 4_245_000],
    },
    labelPoint: null,
  },
  {
    districtId: 'd_fixture_ward_3',
    tileId: 102,
    name: 'Fixture Ward 3',
    level: 'local',
    exact: true,
    outline: {
      svg: 'M0 0 L1000 0 L1000 750 L0 750 Z',
      bbox: [-8_905_000, 4_230_000, -8_897_000, 4_236_000],
    },
    labelPoint: null,
  },
];

function nothing(): void {
  // A callback no test reads.
}

/** OfficeMap's props for a map on the federal level with nothing selected; a test overrides what it reads. */
export function officeMapProps(overrides?: Partial<OfficeMapProps>): OfficeMapProps {
  return {
    meta: FIXTURE_MAP_META,
    coverage: FIXTURE_COVERAGE_ONE,
    issues: FIXTURE_ISSUES,
    officeTypes: FIXTURE_OFFICE_TYPES,
    viewerIssueIds: [],
    viewerDistricts: [],
    homeBounds: null,
    sessionViewport: null,
    level: 'federal',
    colorBy: { issueId: null, metric: 'opportunity' },
    selection: null,
    highlight: null,
    cameraRequest: null,
    insets: { top: 0, right: 0, bottom: 0, left: 0 },
    isOffline: false,
    firstOpenSequence: false,
    testID: 'explore.map',
    onLevelChange: nothing,
    onMetricChange: nothing,
    onSelectionChange: nothing,
    onNearMe: nothing,
    onViewportChange: nothing,
    onCameraRequestEnd: nothing,
    onStateChange: nothing,
    onRetry: nothing,
    ...overrides,
  };
}
