import type { ColorToken } from '@/ui/tokens';

import type { InteractionPreviewState } from './pressable';
import type { QuietRowProps } from './quiet-row';

export const STATES = {
  row: {
    label: 'Job',
    text: 'Certified public accountant',
    testID: 'gallery.quiet-row-row',
  },
  // Words that need more than one line are never cut.
  longText: {
    label: 'Education',
    text: 'Doctor of Philosophy in the History of Land Records and Assessment, Fixture Consolidated University of Wren and the Lower Alder Vale, 1988 · 2 more',
    testID: 'gallery.quiet-row-long-text',
  },
} as const satisfies Readonly<Record<string, QuietRowProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
