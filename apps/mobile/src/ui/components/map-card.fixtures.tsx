import { View } from 'react-native';

import type { ColorToken } from '@/ui/tokens';

import type { MapCardProps } from './map-card';
import type { InteractionPreviewState } from './pressable';

/** An invented four-sided county, in the units of its box. */
const OUTLINE = {
  svg: 'M120 0 L1000 140 L880 1000 L0 760 Z',
  bbox: [0, 0, 20000, 20000],
} as const;

const COUNTY = {
  outline: OUTLINE,
  placeName: 'Fixture Wren County',
  level: 'county',
  levelLabel: 'County',
  approximateText: null,
  openLabel: 'Show Fixture Wren County on the map',
  onPress: () => undefined,
} as const;

const PREVIEW_MAP = <View style={{ flex: 1 }} />;

export const STATES = {
  shape: { ...COUNTY, testID: 'gallery.map-card-shape' },
  // The live map has loaded its code and has drawn nothing yet: the shape stays.
  mapLoading: {
    ...COUNTY,
    map: PREVIEW_MAP,
    mapReady: false,
    testID: 'gallery.map-card-map-loading',
  },
  mapReady: { ...COUNTY, map: PREVIEW_MAP, mapReady: true, testID: 'gallery.map-card-map-ready' },
  // A shape that is not the district's own says so.
  approximate: {
    ...COUNTY,
    placeName: 'Fixture City Council, Ward 3',
    level: 'local',
    levelLabel: 'Local',
    approximateText: 'Check which district you live in.',
    testID: 'gallery.map-card-approximate',
  },
  // With no shape the card is its words, and opens nothing.
  noOutline: { ...COUNTY, outline: null, testID: 'gallery.map-card-no-outline' },
  longPlace: {
    ...COUNTY,
    placeName: 'Fixture County and Lakeview Regional School District Number 12',
    level: 'special',
    levelLabel: 'Special district',
    testID: 'gallery.map-card-long-place',
  },
} as const satisfies Readonly<Record<string, MapCardProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
