import type { ColorToken } from '@/ui/tokens';

import type { CampaignMoneyProps } from './campaign-money';
import type { InteractionPreviewState } from './pressable';

// Every figure here is invented.
const CASH_SOURCE = {
  text: 'Source of the cash on hand: fec.gov',
  url: 'https://www.fec.gov/data/candidate/H6ZZ00001/',
};
const PURPOSES = {
  labels: { open: 'See what it was spent on', close: 'Hide what it was spent on' },
  columns: { purpose: 'Purpose', amount: 'Amount' },
  rows: [
    { id: 'advertising', name: 'Advertising', detail: '62 payments', amount: '$1,204,500' },
    {
      id: 'administrative',
      name: 'Staff, salaries and overhead',
      detail: '310 payments',
      amount: '$640,210',
    },
    { id: 'joined', name: 'Other purposes together', detail: '18 payments', amount: '$42,800' },
  ],
  notes: ['Payments filed with no category are grouped by the purpose the campaign wrote.'],
};

export const STATES = {
  default: {
    spent: {
      figures: [
        {
          id: 'spent',
          label: 'Spent, itemized',
          value: '$1,887,510',
          detail: 'Through Wed, Sep 30, 2026',
          said: "What Dana Fixture's campaign spent in 2025-26, as itemized in its reports: $1,887,510.",
        },
        {
          id: 'cash',
          label: 'Cash on hand',
          value: '$512,300',
          detail: 'On Wed, Sep 30, 2026',
          said: "Dana Fixture's campaign had $512,300 on Wednesday, September 30, 2026.",
        },
      ],
      lines: [
        "A further $84,120 appears in the campaign's report summaries without itemized detail.",
      ],
      source: { ...CASH_SOURCE, testID: 'gallery.campaign-money-default-cash-source' },
    },
    purposes: {
      ...PURPOSES,
      sources: [
        {
          text: "See the payments on the filing agency's site: www.fec.gov",
          url: 'https://www.fec.gov/data/disbursements/',
          testID: 'gallery.campaign-money-default-spending-source',
        },
      ],
    },
    own: {
      figures: [
        { id: 'given', label: 'Own gifts', value: '$25,000', said: 'Own gifts: $25,000.' },
        { id: 'lent', label: 'Own loans', value: '$150,000', said: 'Own loans: $150,000.' },
      ],
      line: "Dana Fixture's own money in the campaign, as reported. A loan may be paid back later.",
    },
    testID: 'gallery.campaign-money-default',
  },
  // Only the cash is known, and the person put nothing in.
  cashAlone: {
    spent: {
      figures: [
        {
          id: 'cash',
          label: 'Cash on hand',
          value: '$0',
          detail: 'On Wed, Sep 30, 2026',
          said: "Dana Fixture's campaign had $0 on Wednesday, September 30, 2026.",
        },
      ],
      lines: [],
      source: null,
    },
    purposes: null,
    own: {
      figures: [],
      line: 'Dana Fixture reported putting no money of their own into the campaign.',
    },
    testID: 'gallery.campaign-money-cash-alone',
  },
  // A loan is on file, and whether anything was given is not.
  loanAlone: {
    spent: null,
    purposes: null,
    own: {
      figures: [
        { id: 'given', label: 'Own gifts', value: null, said: null },
        { id: 'lent', label: 'Own loans', value: '$150,000', said: 'Own loans: $150,000.' },
      ],
      line: "Dana Fixture's own money in the campaign, as reported. A loan may be paid back later.",
    },
    testID: 'gallery.campaign-money-loan-alone',
  },
} as const satisfies Readonly<Record<string, CampaignMoneyProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
