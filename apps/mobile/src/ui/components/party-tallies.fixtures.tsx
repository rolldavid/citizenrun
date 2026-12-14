import type { ColorToken } from '@/ui/tokens';

import type { PartyTalliesProps } from './party-tallies';
import type { InteractionPreviewState } from './pressable';

// Every party here is invented.
export const STATES = {
  twoParties: { text: 'Fixture Party A 12 yes, 194 no; Fixture Party B 214 yes, 2 no' },
  // As many parties as a roll call is likely to name: the line wraps on a narrow phone.
  long: {
    text: 'Fixture Party A 12 yes, 194 no; Fixture Party B 214 yes, 2 no; Fixture Party C 3 yes, 1 no; Fixture Party D 0 yes, 2 no; Fixture Party E 1 yes, 0 no',
  },
} as const satisfies Readonly<Record<string, PartyTalliesProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
