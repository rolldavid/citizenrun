import type { ColorToken } from '@/ui/tokens';

import type { InteractionPreviewState } from './pressable';
import type { SegmentedControlProps } from './segmented-control';

const change = (): void => undefined;

/** The map's four levels. */
const LEVELS = [
  { value: 'local', label: 'Local' },
  { value: 'county', label: 'County' },
  { value: 'state', label: 'State' },
  { value: 'federal', label: 'Federal' },
] as const;

export const STATES = {
  // The two ways to see the results, each with its icon.
  modes: {
    label: 'View',
    value: 'grid',
    options: [
      { value: 'grid', label: 'Grid', icon: 'grid' },
      { value: 'map', label: 'Map', icon: 'map' },
    ],
    onChange: change,
    testID: 'gallery.segmented-control-modes',
  },
  levels: {
    label: 'Level',
    value: 'local',
    options: LEVELS,
    onChange: change,
    ground: 'surface',
    testID: 'gallery.segmented-control-levels',
  },
  levelsOnBg: {
    label: 'Level',
    value: 'local',
    options: LEVELS,
    onChange: change,
    ground: 'bg',
    testID: 'gallery.segmented-control-levels-on-bg',
  },
  // The crop of a photo.
  ratio: {
    label: 'Crop',
    value: 'portrait',
    options: [
      { value: 'square', label: 'Square' },
      { value: 'portrait', label: '4:5' },
    ],
    onChange: change,
    testID: 'gallery.segmented-control-ratio',
  },
  levelsFocus: {
    label: 'Level',
    value: 'local',
    options: LEVELS,
    onChange: change,
    ground: 'surface',
    testID: 'gallery.segmented-control-levels-focus',
  },
} as const satisfies Readonly<Record<string, SegmentedControlProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {
  levelsFocus: { focused: true },
};

// A control told it stands on the surface is shown there.
export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {
  levels: 'surface',
  levelsFocus: 'surface',
};
