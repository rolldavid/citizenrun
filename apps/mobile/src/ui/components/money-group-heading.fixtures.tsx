import type { ColorToken } from '@/ui/tokens';

import type { MoneyGroupHeadingProps } from './money-group-heading';
import type { InteractionPreviewState } from './pressable';

// An invented name of 60 characters.
const LONG_NAME = 'Dana Alexandria Fixture-Montgomery de la Fixture of Wren, ZZ';

export const STATES = {
  label: { text: "Committees' own contributions to the campaign", sentence: false, level: 3 },
  sentence: {
    text: "Money given to Dana Fixture's leadership PAC, which is separate from the campaign.",
    sentence: true,
    level: 3,
  },
  // The whole sentence with a long name: both of its sentences stay.
  sentenceLong: {
    text: `Spending by others, for or against ${LONG_NAME}. Not received by ${LONG_NAME}'s campaign.`,
    sentence: true,
    level: 3,
  },
} as const satisfies Readonly<Record<string, MoneyGroupHeadingProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
