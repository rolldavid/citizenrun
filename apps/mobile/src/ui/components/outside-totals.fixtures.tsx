import type { ColorToken } from '@/ui/tokens';

import type { OutsideKind, OutsideTotalsProps } from './outside-totals';
import type { InteractionPreviewState } from './pressable';

// Every person and amount here is invented.
const NAME = 'Dana Fixture';
const HEAD = {
  title: 'Outside spending',
  note: 'Others spent this. The campaign did not receive it, and it is not part of the money raised.',
};
export const INDEPENDENT: OutsideKind = {
  id: 'independent',
  label: 'Independent spending (2025-26)',
  sides: [
    {
      id: 'support',
      label: 'For',
      figure: '$1,243,500',
      said: `Independent spending supporting ${NAME} in 2025-26: $1,243,500.`,
    },
    {
      id: 'oppose',
      label: 'Against',
      figure: '$981,200',
      said: `Independent spending opposing ${NAME} in 2025-26: $981,200.`,
    },
  ],
};
export const MEMBERS: OutsideKind = {
  id: 'members',
  label: "Organizations' messages to their own members (2025-26)",
  sides: [
    {
      id: 'support',
      label: 'For',
      figure: '$42,100',
      said: `Organizations' communications to their own members supporting ${NAME} in 2025-26: $42,100.`,
    },
  ],
};
const NAMING: OutsideKind = {
  id: 'naming',
  label: "Electioneering communications, the FEC's calculated share (2025-26)",
  sides: [
    {
      id: 'none',
      label: 'Side not stated',
      figure: '$126,000',
      said: `Electioneering communications that name ${NAME} in 2025-26: $126,000, the FEC's calculated share. The reports do not say for or against.`,
    },
  ],
};

export const STATES = {
  default: { ...HEAD, kinds: [INDEPENDENT], testID: 'gallery.outside-totals-default' },
  everyKind: {
    ...HEAD,
    kinds: [INDEPENDENT, MEMBERS, NAMING],
    testID: 'gallery.outside-totals-every-kind',
  },
  oneSide: { ...HEAD, kinds: [MEMBERS], testID: 'gallery.outside-totals-one-side' },
  long: {
    ...HEAD,
    kinds: [
      {
        id: 'independentSoFar',
        label:
          'Independent spending, from the spenders identified so far (Jan 1, 2025 to Dec 31, 2026)',
        sides: INDEPENDENT.sides.map((side) => ({ ...side, figure: '$1,243,500,000' })),
      },
    ],
    testID: 'gallery.outside-totals-long',
  },
} as const satisfies Readonly<Record<string, OutsideTotalsProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
