import type { ColorToken } from '@/ui/tokens';

import type { CampaignTotalsProps } from './campaign-totals';
import { IconButton } from './icon-button';
import type { InteractionPreviewState } from './pressable';

// Every person and amount here is invented.
const LABELS = {
  open: 'What is behind these amounts',
  close: 'Hide what is behind these amounts',
};
const SPENT = {
  id: 'spent',
  label: 'Spent',
  value: '$3,204,118',
  said: 'Spent: $3,204,118.',
};
const CASH = {
  id: 'cash',
  label: 'Cash on hand',
  value: '$1,078,382',
  said: 'Cash on hand: $1,078,382.',
};
const DAY = 'From reports through Wed, Sep 30, 2026';
const source = (state: string) => ({
  text: 'Source: www.fec.gov',
  url: 'https://www.fec.gov/data/candidate/H6ZZ00001/',
  testID: `gallery.campaign-totals-${state}-source`,
});

export const STATES = {
  default: {
    raised: { label: 'Raised, 2025-26', value: '$4,282,500' },
    beside: [SPENT, CASH],
    lines: ['The campaign owes $120,000.'],
    day: DAY,
    detail: {
      labels: LABELS,
      groups: [
        {
          id: 'from',
          heading: 'Where it came from',
          facts: [
            {
              id: 'committees',
              label: 'Committees',
              value: '$912,300',
              note: '21% of the total',
            },
            { id: 'individuals', label: 'Named gifts', value: '$2,488,000' },
            {
              id: 'homeState',
              label: 'From Colorado',
              value: '64%',
              note: "Of the named gifts with the giver's state on file",
            },
            {
              id: 'homeDistrict',
              label: 'From the district',
              value: '38%',
              note: "Of the named gifts with the giver's state on file",
            },
          ],
        },
        {
          id: 'own',
          heading: 'Own money',
          facts: [
            { id: 'given', label: 'Gifts', value: '$25,000' },
            { id: 'lent', label: 'Loans', value: '$150,000' },
            { id: 'repaid', label: 'Loans paid back', value: '$30,000' },
          ],
        },
      ],
      lines: [
        "Dana Fixture's campaign raised $4,282,500 in 2025-26, as reported to the Federal Election Commission.",
        'The amounts begin on Wed, Jan 1, 2025.',
      ],
      sources: [source('default')],
    },
    testID: 'gallery.campaign-totals-default',
  },
  // A state's label with its days, beside the share control.
  longLabel: {
    raised: {
      label: 'Contributions reported, Jan 1, 2017 to Dec 31, 2020',
      value: '$1,842,300',
    },
    share: (
      <IconButton
        icon="share"
        label="Share"
        tone="brand"
        size="sm"
        testID="gallery.campaign-totals-share"
      />
    ),
    beside: [SPENT],
    lines: [],
    day: null,
    detail: null,
    testID: 'gallery.campaign-totals-long-label',
  },
  // A person with several campaigns, whose cash was filed below zero, so nothing is said of it.
  several: {
    raised: { label: 'Raised, 2025-26', value: '$6,500,000' },
    beside: [SPENT],
    lines: [
      'Some of their campaigns in this period may not be in these amounts.',
      'Debts reported: $120,000.',
    ],
    day: DAY,
    detail: {
      labels: LABELS,
      groups: [],
      lines: [],
      sources: [source('several')],
    },
    testID: 'gallery.campaign-totals-several',
  },
  // The cash is of a later day than the rest, and nothing is owed.
  otherDay: {
    raised: { label: 'Raised, 2025-26', value: '$12,345,678' },
    beside: [
      { ...SPENT, value: '$11,204,118', said: 'Spent: $11,204,118.' },
      { ...CASH, detail: 'On Mon, Nov 23, 2026' },
    ],
    lines: [],
    day: DAY,
    detail: null,
    testID: 'gallery.campaign-totals-other-day',
  },
  // A report that states zeros: a zero is said as one.
  zero: {
    raised: { label: 'Raised, 2025-26', value: '$0' },
    beside: [
      { ...SPENT, value: '$0', said: 'Spent: $0.' },
      { ...CASH, value: '$0', said: 'Cash on hand: $0.' },
    ],
    lines: [],
    day: DAY,
    detail: null,
    testID: 'gallery.campaign-totals-zero',
  },
  // Only what was raised is on file.
  raisedAlone: {
    raised: { label: 'Contributions reported', value: '$86,250' },
    beside: [],
    lines: ['Spending and cash on hand are not known yet.'],
    day: null,
    detail: null,
    testID: 'gallery.campaign-totals-raised-alone',
  },
  notKnown: {
    raised: { label: 'Raised, 2025-26', value: null },
    beside: [],
    lines: [],
    day: null,
    detail: null,
    testID: 'gallery.campaign-totals-not-known',
  },
} as const satisfies Readonly<Record<string, CampaignTotalsProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
