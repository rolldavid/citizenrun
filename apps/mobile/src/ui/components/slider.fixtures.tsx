import type { ColorToken } from '@/ui/tokens';

import type { InteractionPreviewState } from './pressable';
import type { SliderProps } from './slider';

const change = (): void => undefined;

export const STATES = {
  middle: { label: 'Size', value: 50, onChange: change, testID: 'gallery.slider-middle' },
  least: { label: 'Size', value: 0, onChange: change, testID: 'gallery.slider-least' },
  most: { label: 'Size', value: 100, onChange: change, testID: 'gallery.slider-most' },
} as const satisfies Readonly<Record<string, SliderProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {
  middle: 'surface',
  least: 'surface',
  most: 'surface',
};
