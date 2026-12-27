import { View } from 'react-native';

import type { ColorToken } from '@/ui/tokens';

import type { MapCardProps } from './map-card';
import type { InteractionPreviewState } from './pressable';

const COUNTY = {
  placeName: 'Fixture Wren County',
  levelLabel: 'County',
  approximateText: null,
  openLabel: 'Show Fixture Wren County on the map',
  onPress: () => undefined,
} as const;

const PREVIEW_MAP = <View style={{ flex: 1 }} />;
/** A picture that fills the place it is given. */
const PREVIEW_PICTURE = <View style={{ flex: 1 }} testID="gallery.map-card-picture" />;

export const STATES = {
  still: { ...COUNTY, testID: 'gallery.map-card-still' },
  // The still picture a page gives in place of the pin.
  stillPicture: {
    ...COUNTY,
    stillPicture: PREVIEW_PICTURE,
    testID: 'gallery.map-card-still-picture',
  },
  // The live map has loaded its code and has drawn nothing yet: the still picture stays.
  mapLoading: {
    ...COUNTY,
    map: PREVIEW_MAP,
    mapReady: false,
    testID: 'gallery.map-card-map-loading',
  },
  mapReady: { ...COUNTY, map: PREVIEW_MAP, mapReady: true, testID: 'gallery.map-card-map-ready' },
  // The small picture in the map's corner.
  withInset: {
    ...COUNTY,
    map: PREVIEW_MAP,
    mapReady: true,
    inset: PREVIEW_PICTURE,
    testID: 'gallery.map-card-with-inset',
  },
  // A shape that is not the district's own says so.
  approximate: {
    ...COUNTY,
    placeName: 'Fixture City Council, Ward 3',
    levelLabel: 'Local',
    approximateText: 'Check which district you live in.',
    testID: 'gallery.map-card-approximate',
  },
  // A place with no lines on file: the still picture and the words, and nothing to open.
  noOutline: { ...COUNTY, onPress: null, testID: 'gallery.map-card-no-outline' },
  longPlace: {
    ...COUNTY,
    placeName: 'Fixture County and Lakeview Regional School District Number 12',
    levelLabel: 'Special district',
    testID: 'gallery.map-card-long-place',
  },
} as const satisfies Readonly<Record<string, MapCardProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
