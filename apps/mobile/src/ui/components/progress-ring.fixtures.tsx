import type { ColorToken } from '@/ui/tokens';

import type { InteractionPreviewState } from './pressable';
import type { ProgressRingProps } from './progress-ring';

export const STATES = {
  twoOfFive: {
    value: 2,
    max: 5,
    centre: { figure: '2 of 5', words: 'steps done' },
    accessibilityLabel: 'Run plan: 2 of 5 steps done',
    testID: 'gallery.progress-ring-two-of-five',
  },
  none: {
    value: 0,
    max: 5,
    centre: { figure: '0 of 5', words: 'steps done' },
    accessibilityLabel: 'Run plan: 0 of 5 steps done',
  },
  all: {
    value: 5,
    max: 5,
    centre: { figure: '5 of 5', words: 'steps done' },
    accessibilityLabel: 'Run plan: 5 of 5 steps done',
  },
  // A ring that says nothing in its middle: the words beside it do.
  noCentre: { value: 3, max: 4, centre: null, accessibilityLabel: '3 of 4 forms filed' },
  small: {
    value: 2,
    max: 5,
    centre: { figure: '2', words: 'of 5' },
    size: 96,
    accessibilityLabel: 'Run plan: 2 of 5 steps done',
  },
  // The arc draws once, the first time the item is seen.
  withMotion: {
    value: 2,
    max: 5,
    centre: { figure: '2 of 5', words: 'steps done' },
    itemKey: 'fixture-progress-ring',
    accessibilityLabel: 'Run plan: 2 of 5 steps done',
  },
} as const satisfies Readonly<Record<string, ProgressRingProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
