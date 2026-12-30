import type { ColorToken } from '@/ui/tokens';

import type { DeadlineLineProps } from './deadline-line';
import type { InteractionPreviewState } from './pressable';

export const STATES = {
  row: { text: 'Closes Fri, Nov 27', testID: 'gallery.deadline-line-row' },
  rowAt: {
    text: 'Closes Fri, Nov 27 at 5:00 pm Pacific',
    testID: 'gallery.deadline-line-row-at',
  },
  // Seven days left or fewer: the flag, then the closing date.
  rowFlag: {
    text: 'Closes Fri, Nov 20',
    flagLabel: '5 days to file',
    testID: 'gallery.deadline-line-row-flag',
  },
  rowUnknown: {
    text: 'Filing closes: date unavailable',
    testID: 'gallery.deadline-line-row-unknown',
  },
  rowNone: {
    text: 'Next election not known yet',
    testID: 'gallery.deadline-line-row-none',
  },
} as const satisfies Readonly<Record<string, DeadlineLineProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
