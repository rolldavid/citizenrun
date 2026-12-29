import type { ColorToken } from '@/ui/tokens';

import type { DeadlineBlockProps } from './deadline-block';
import type { InteractionPreviewState } from './pressable';

export const STATES = {
  open: {
    state: 'open',
    daysLeft: 12,
    headline: '12 days left to file',
    flagLabel: null,
    lines: ['Closes Fri, Nov 27, 2026 at 5:00 pm Pacific.'],
    testID: 'gallery.deadline-block-open',
  },
  // Seven days left or fewer: the headline is a flag, and the closing date follows it.
  openSoon: {
    state: 'open',
    daysLeft: 5,
    headline: '5 days left to file',
    flagLabel: '5 days to file',
    lines: ['Closes Fri, Nov 20, 2026 at 5:00 pm Pacific.'],
    testID: 'gallery.deadline-block-open-soon',
  },
  notOpen: {
    state: 'not_open',
    daysLeft: null,
    headline: 'Filing opens in 9 days, on Mon, Nov 23',
    flagLabel: null,
    lines: ['Opens Mon, Nov 23, 2026.'],
    testID: 'gallery.deadline-block-not-open',
  },
  closed: {
    state: 'closed',
    daysLeft: null,
    headline: 'Filing closed',
    flagLabel: null,
    lines: ['Closed Fri, Nov 6, 2026.'],
    testID: 'gallery.deadline-block-closed',
  },
  unknown: {
    state: 'unknown',
    daysLeft: null,
    headline: 'Filing deadline',
    flagLabel: null,
    lines: ['Date unavailable'],
    testID: 'gallery.deadline-block-unknown',
  },
  // The ticks cut on and the flag dips once, the first time the item is seen.
  withMotion: {
    state: 'open',
    daysLeft: 5,
    headline: '5 days left to file',
    flagLabel: '5 days to file',
    lines: ['Closes Fri, Nov 20, 2026 at 5:00 pm Pacific.'],
    itemKey: 'fixture-deadline-block',
    testID: 'gallery.deadline-block-with-motion',
  },
} as const satisfies Readonly<Record<string, DeadlineBlockProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
