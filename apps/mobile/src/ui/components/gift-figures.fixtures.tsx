import type { ColorToken } from '@/ui/tokens';

import type { GiftFiguresProps } from './gift-figures';
import type { InteractionPreviewState } from './pressable';

// Every figure here is invented.
const SMALL = {
  label: 'From small donors',
  figure: '$614,800',
  share: { of: 0.25, label: '25% of the money from individuals' },
  line: '$614,800 came from donors who gave $200 or less, 25% of the $2,457,000 from individuals.',
};
const GIFTS = {
  figures: [
    { id: 'count', label: 'Itemized gifts', value: '9,480', said: 'Itemized gifts: 9,480.' },
    { id: 'average', label: 'Average gift', value: '$194.32', said: 'Average gift: $194.32.' },
    { id: 'median', label: 'Median gift', value: '$100', said: 'Median gift: $100.' },
  ],
  lines: [
    'About 6,120 donors gave 9,480 itemized gifts, in reports through Tuesday, June 30, 2026.',
    'This covers itemized gifts, from donors who gave more than $200.',
  ],
};

export const STATES = {
  default: {
    smallDonors: SMALL,
    gifts: {
      ...GIFTS,
      rule: {
        text: 'The rule on naming donors: fec.gov',
        url: 'https://www.fec.gov/regulations/104-8/',
        testID: 'gallery.gift-figures-default-rule',
      },
    },
    testID: 'gallery.gift-figures-default',
  },
  // No share: the money from individuals is not all known.
  amountOnly: {
    smallDonors: {
      ...SMALL,
      share: null,
      line: '$614,800 came from donors who gave $200 or less.',
    },
    gifts: null,
    testID: 'gallery.gift-figures-amount-only',
  },
  noSmallDonors: {
    smallDonors: {
      ...SMALL,
      figure: '$0',
      share: { of: 0, label: '0% of the money from individuals' },
      line: '$0 came from donors who gave $200 or less, 0% of the $2,457,000 from individuals.',
    },
    gifts: null,
    testID: 'gallery.gift-figures-no-small-donors',
  },
  giftsOnly: {
    smallDonors: null,
    gifts: { ...GIFTS, rule: null },
    testID: 'gallery.gift-figures-gifts-only',
  },
} as const satisfies Readonly<Record<string, GiftFiguresProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
