import { View } from 'react-native';

import type { ColorToken } from '@/ui/tokens';

import type { MapCardProps } from './map-card';
import { PlacePicture } from './place-picture';
import type { InteractionPreviewState } from './pressable';

const COUNTY = {
  placeName: 'Fixture Wren County',
  levelLabel: 'County',
  approximateText: null,
  openLabel: 'Show Fixture Wren County on the map',
  onPress: () => undefined,
} as const;

const PREVIEW_MAP = <View style={{ flex: 1 }} />;
/** A seat whose district is too small to be seen in its state: a pin in it. */
const PLACE = {
  state: 'NC',
  district: { name: COUNTY.placeName, geometryQuality: 'exact' },
  outline: {
    svg: 'M180 0 L720 40 L1000 260 L930 690 L640 1000 L210 930 L0 560 L60 190 Z',
    bbox: [-8800000, 4200000, -8780000, 4220000],
  },
} as const;

export const STATES = {
  still: { ...COUNTY, testID: 'gallery.map-card-still' },
  // The still picture a page gives in place of the pin.
  stillPicture: {
    ...COUNTY,
    stillPicture: <PlacePicture variant="still" {...PLACE} />,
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
    inset: <PlacePicture variant="inset" {...PLACE} />,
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
