import type { ColorToken } from '@/ui/tokens';

import type { InteractionPreviewState } from './pressable';
import type { RunCelebrationProps } from './run-celebration';

const CELEBRATION = {
  open: true,
  onEnd: (): void => undefined,
  office: {
    title: 'County Treasurer',
    place: 'Fixture Wren County, ZZ',
    illustration: 'county-treasurer',
  },
  next: 'Your run plan opens next.',
} as const;

export const STATES = {
  opens: { ...CELEBRATION, testID: 'gallery.run-celebration-opens' },
  longOffice: {
    ...CELEBRATION,
    office: {
      title: 'Soil and Water Conservation District Supervisor, Subdistrict 4',
      place: 'Fixture Upper Marlow and Lower Marlow Joint Conservation District, ZZ',
      illustration: 'county-treasurer',
    },
    testID: 'gallery.run-celebration-long-office',
  },
} as const satisfies Readonly<Record<string, RunCelebrationProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
