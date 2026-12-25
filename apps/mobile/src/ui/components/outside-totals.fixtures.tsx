import type { ColorToken } from '@/ui/tokens';

import type { OutsideKind, OutsideTotalsProps } from './outside-totals';
import type { InteractionPreviewState } from './pressable';

// Every person and amount here is invented.
const NAME = 'Dana Fixture';
const HEAD = {
  title: 'Outside spending',
  note: 'Others spent this. The campaign did not receive it, and it is not part of the money raised.',
};
const SOURCE = {
  text: 'Source: fec.gov',
  url: 'https://www.fec.gov/data/',
};
export const INDEPENDENT: OutsideKind = {
  id: 'independent',
  label: 'Independent spending (2025-26)',
  sides: [
    {
      id: 'support',
      label: 'For',
      value: '$1,243,500',
      said: `Independent spending supporting ${NAME} in 2025-26: $1,243,500.`,
    },
    {
      id: 'oppose',
      label: 'Against',
      value: '$981,200',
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
      value: '$42,100',
      said: `Organizations' communications to their own members supporting ${NAME} in 2025-26: $42,100.`,
    },
    {
      id: 'oppose',
      label: 'Against',
      value: null,
      none: 'No spending against this person is listed',
      said: "Organizations' messages to their own members. Against: No spending against this person is listed.",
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
      value: '$126,000',
      said: `Electioneering communications that name ${NAME} in 2025-26: $126,000, the FEC's calculated share. The reports do not say for or against.`,
    },
  ],
};

export const STATES = {
  default: {
    ...HEAD,
    kinds: [INDEPENDENT],
    source: { ...SOURCE, testID: 'gallery.outside-totals-default-source' },
    testID: 'gallery.outside-totals-default',
  },
  everyKind: {
    ...HEAD,
    kinds: [INDEPENDENT, MEMBERS, NAMING],
    source: null,
    testID: 'gallery.outside-totals-every-kind',
  },
  oneSide: {
    ...HEAD,
    kinds: [MEMBERS],
    source: null,
    testID: 'gallery.outside-totals-one-side',
  },
  // A state's file can hold spenders nobody has identified, so a side with no total is not known.
  sideNotKnown: {
    ...HEAD,
    kinds: [
      {
        id: 'independentSoFar',
        label:
          'Independent spending, from the spenders identified so far (Jan 1, 2021 to Dec 31, 2024)',
        sides: [
          {
            id: 'support',
            label: 'For',
            value: '$81,200',
            said: `Independent spending supporting ${NAME}: $81,200.`,
          },
          { id: 'oppose', label: 'Against', value: null, said: null },
        ],
      },
    ],
    source: null,
    testID: 'gallery.outside-totals-side-not-known',
  },
  long: {
    ...HEAD,
    kinds: [
      {
        id: 'independentSoFar',
        label:
          'Independent spending, from the spenders identified so far (Jan 1, 2025 to Dec 31, 2026)',
        sides: INDEPENDENT.sides.map((side) => ({ ...side, value: '$1,243,500,000' })),
      },
    ],
    source: null,
    testID: 'gallery.outside-totals-long',
  },
} as const satisfies Readonly<Record<string, OutsideTotalsProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
