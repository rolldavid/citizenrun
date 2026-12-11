import type { ColorToken } from '@/ui/tokens';

import type { CompositionLineProps } from './composition-line';
import type { InteractionPreviewState } from './pressable';

// The body is invented.
const SPLIT =
  'Of the 40 measures counted in the Fixture Senate since 2023, 18 were backed by most Republicans and opposed by most Democrats, 15 the reverse, and 7 had majorities of both.';

export const STATES = {
  one: { lines: [SPLIT], testID: 'gallery.composition-line-one' },
  withProcedural: {
    lines: [SPLIT, '5 measures decided only on procedural votes are listed, not counted.'],
    testID: 'gallery.composition-line-with-procedural',
  },
} as const satisfies Readonly<Record<string, CompositionLineProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
