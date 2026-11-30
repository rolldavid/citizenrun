// MAP-parity: the 12 layer states of the layer tests (TEST-map-style-parity) and the fixture deps.
import { MAP_LEGEND, mapThemeTokens } from '@citizenrun/shared';

import type { ThemeName } from '@/ui/tokens';

import type { ColorSlot, MapLayerDeps, MapLayerState, MapLevel } from '../layers';
import {
  FIXTURE_OFFICE_TYPES,
  FIXTURE_SPRITE_NAMES,
  FIXTURE_TODAY,
} from './tile-properties.fixtures';

const RENT: ColorSlot = { mode: { kind: 'issue', issueId: 'rent-housing' }, metric: 'opportunity' };

function levelState(level: MapLevel): MapLayerState {
  const off = { visible: false, shown: false };
  const on = { visible: true, shown: true };
  return {
    levels: {
      federal: level === 'federal' ? on : off,
      state: level === 'state' ? on : off,
      local: level === 'local' ? on : off,
      county: level === 'county' ? on : off,
    },
    slots: { a: RENT, b: RENT, active: 'a' },
    dimmed: false,
    selectedDistrict: null,
    selectedPlaceTileId: null,
    viewerTileIds: { federal: [], state: [], local: [101, 102], county: [] },
    today: FIXTURE_TODAY,
    pinsShown: true,
    pulse: 'high',
    reducedMotion: false,
  };
}

function onLocal(change: Partial<MapLayerState>, slot?: ColorSlot): MapLayerState {
  const base = levelState('local');
  const slots = slot === undefined ? base.slots : { a: slot, b: slot, active: 'a' as const };
  return { ...base, slots, ...change };
}

export const LAYER_TEST_STATES: readonly { name: string; state: MapLayerState }[] = [
  { name: 'federal', state: levelState('federal') },
  { name: 'state', state: levelState('state') },
  { name: 'local', state: levelState('local') },
  { name: 'county', state: levelState('county') },
  {
    name: 'mine-ease',
    state: onLocal(
      {},
      { mode: { kind: 'mine', issueIds: ['rent-housing', 'climate', 'schools'] }, metric: 'ease' },
    ),
  },
  { name: 'all-pay', state: onLocal({}, { mode: { kind: 'all' }, metric: 'pay' }) },
  { name: 'issue-deadline', state: onLocal({}, { ...RENT, metric: 'deadline' }) },
  {
    name: 'district-selected',
    state: onLocal({ selectedDistrict: { level: 'local', tileId: 101 }, dimmed: true }),
  },
  { name: 'place-selected', state: onLocal({ selectedPlaceTileId: 1030 }) },
  { name: 'pins-hidden', state: onLocal({ pinsShown: false }) },
  { name: 'pulse-low', state: onLocal({ pulse: 'low' }) },
  { name: 'reduced-motion', state: onLocal({ reducedMotion: true }) },
];

/** The layer module's deps for one theme; 13 is a fixture value of MapMeta.clusterBelowZoom. */
export function fixtureDeps(theme: ThemeName, hover: boolean): MapLayerDeps {
  return {
    tokens: mapThemeTokens(theme),
    legend: MAP_LEGEND,
    clusterBelowZoom: 13,
    officeTypes: FIXTURE_OFFICE_TYPES,
    spriteNames: FIXTURE_SPRITE_NAMES,
    strings: { thousandSuffix: 'K' },
    hover,
  };
}
