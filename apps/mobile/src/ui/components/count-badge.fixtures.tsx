import type { ColorToken } from '@/ui/tokens';

import type { CountBadgeProps } from './count-badge';
import type { InteractionPreviewState } from './pressable';

export const STATES = {
  one: { count: 1 },
  nine: { count: 9 },
  ninetyNine: { count: 99 },
  overflow: { count: 100 },
  // Draws nothing.
  zero: { count: 0 },
  // Something is new, and how much is not known.
  some: { count: 'some' },
  row: { count: 14, size: 'row' },
  // Named for a test: the one badge that carries an id.
  withTestID: { count: 3, testID: 'gallery.count-badge-with-test-id' },
} as const satisfies Readonly<Record<string, CountBadgeProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
