import type { ColorToken } from '@/ui/tokens';

import type { LeanBarProps } from './lean-bar';
import type { InteractionPreviewState } from './pressable';

const DEMOCRATIC = 'More Democratic';
const REPUBLICAN = 'More Republican';

export const STATES = {
  dem: {
    points: 12,
    text: 'D+12',
    approximate: false,
    leadingLabel: DEMOCRATIC,
    trailingLabel: REPUBLICAN,
    accessibilityLabel: 'Leans Democratic by 12 points.',
    testID: 'gallery.lean-bar-dem',
  },
  rep: {
    points: -15,
    text: 'R+15',
    approximate: false,
    leadingLabel: DEMOCRATIC,
    trailingLabel: REPUBLICAN,
    accessibilityLabel: 'Leans Republican by 15 points.',
    testID: 'gallery.lean-bar-rep',
  },
  // An estimate: the disc's place reads the raw points, the figure the rounded ones.
  approximate: {
    points: -12.75,
    text: 'R+13',
    approximate: true,
    leadingLabel: DEMOCRATIC,
    trailingLabel: REPUBLICAN,
    accessibilityLabel: 'Leans Republican by about 13 points.',
    testID: 'gallery.lean-bar-approximate',
  },
  even: {
    points: 0.4,
    text: 'Even',
    approximate: false,
    leadingLabel: DEMOCRATIC,
    trailingLabel: REPUBLICAN,
    accessibilityLabel: 'Votes about evenly.',
    testID: 'gallery.lean-bar-even',
  },
  // Past half the bar: the disc stands at its end.
  strong: {
    points: 80,
    text: 'D+80',
    approximate: false,
    leadingLabel: DEMOCRATIC,
    trailingLabel: REPUBLICAN,
    accessibilityLabel: 'Leans Democratic by 80 points.',
    testID: 'gallery.lean-bar-strong',
  },
  unknown: {
    points: null,
    text: null,
    approximate: false,
    leadingLabel: DEMOCRATIC,
    trailingLabel: REPUBLICAN,
    accessibilityLabel: 'How the district votes is not known yet.',
    testID: 'gallery.lean-bar-unknown',
  },
} as const satisfies Readonly<Record<string, LeanBarProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
