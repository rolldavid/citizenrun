import type { ColorToken } from '@/ui/tokens';

import type { InteractionPreviewState } from './pressable';
import type { UnderReviewProps } from './under-review';

export const STATES = {
  plain: { text: 'Under review', testID: 'gallery.under-review-plain' },
  // What stays visible of a held vote: its measure, its date and its motion. All invented.
  withContext: {
    text: 'Under review',
    context: 'Fixture Roads Act · Tuesday, March 3, 2026 · On passage',
    testID: 'gallery.under-review-with-context',
  },
} as const satisfies Readonly<Record<string, UnderReviewProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
