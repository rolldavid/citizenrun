import { View } from 'react-native';
import type { ColorToken } from '@/ui/tokens';

import type { MiniMapStillProps } from './mini-map-still';
import type { InteractionPreviewState } from './pressable';

/** An invented four-sided county, in the units of its box. */
const OUTLINE = {
  svg: 'M120 0 L1000 140 L880 1000 L0 760 Z',
  bbox: [0, 0, 20000, 20000],
} as const;

const EXACT = {
  outline: OUTLINE,
  placeName: 'Fixture Wren County',
  levelLabel: 'County',
  approximateText: null,
  openLabel: 'Show Fixture Wren County on the map',
  onPress: null,
} as const;

const PREVIEW_MAP = <View style={{ flex: 1 }} />;
export const STATES = {
  mapReady: {
    ...EXACT,
    map: PREVIEW_MAP,
    mapReady: true,
    testID: 'gallery.mini-map-still-map-ready',
  },
  mapLoading: {
    ...EXACT,
    map: PREVIEW_MAP,
    mapReady: false,
    testID: 'gallery.mini-map-still-map-loading',
  },
  stillOnly: { ...EXACT, map: null, testID: 'gallery.mini-map-still-still-only' },
  notPressable: { ...EXACT, testID: 'gallery.mini-map-still-not-pressable' },
  special: {
    ...EXACT,
    placeName: 'Fixture Creek Water District',
    levelLabel: 'Special district',
    testID: 'gallery.mini-map-still-special',
  },
  textScale: {
    ...EXACT,
    placeName: 'Fixture County and Lakeview Regional School District Number 12',
    testID: 'gallery.mini-map-still-text-scale',
  },
  exact: { ...EXACT, testID: 'gallery.mini-map-still-exact' },
  // A shape that is not the district's own says so under the level.
  approximate: {
    ...EXACT,
    approximateText: 'Check which district you live in.',
    testID: 'gallery.mini-map-still-approximate',
  },
  noOutline: { ...EXACT, outline: null, testID: 'gallery.mini-map-still-no-outline' },
  // The row opens the map on the district: one button, with its chevron.
  pressable: {
    ...EXACT,
    onPress: () => undefined,
    testID: 'gallery.mini-map-still-pressable',
  },
  longPlace: {
    ...EXACT,
    placeName: 'Fixture Charlotte and Mecklenburg County Consolidated Area',
    openLabel: 'Show Fixture Charlotte and Mecklenburg County Consolidated Area on the map',
    testID: 'gallery.mini-map-still-long-place',
  },
  // Path data the shape does not read: the square stays empty.
  invalidOutline: {
    ...EXACT,
    outline: { ...OUTLINE, svg: 'M0 0 C10 10 Z' },
    testID: 'gallery.mini-map-still-invalid-outline',
  },
} as const satisfies Readonly<Record<string, MiniMapStillProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
