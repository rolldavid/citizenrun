import type { ColorToken } from '@/ui/tokens';

import { INDEPENDENT } from './outside-totals.fixtures';
import type { MoneyHistoryEntryProps, MoneyHistoryProps } from './money-history';
import type { InteractionPreviewState } from './pressable';

// Every campaign and amount here is invented.
/** The last day the reports of each two years run through, the newest first. */
const THROUGH = [
  'Wednesday, September 30, 2026',
  'Tuesday, December 31, 2024',
  'Saturday, December 31, 2022',
  'Thursday, December 31, 2020',
  'Monday, December 31, 2018',
  'Saturday, December 31, 2016',
  'Wednesday, December 31, 2014',
];

function entry(
  state: string,
  at: number,
  over: Partial<MoneyHistoryEntryProps>,
): MoneyHistoryEntryProps {
  const testID = `gallery.money-history-${state}-${String(at)}`;
  const through = THROUGH[at] ?? 'Wednesday, September 30, 2026';
  return {
    id: String(at),
    heading: `${String(2025 - at * 2)}-${String(26 - at * 2)} · Federal`,
    amount: '$2,876,109',
    shownAbove: null,
    office: null,
    lines: [`Raised, in reports through ${through}`],
    figures: [],
    covered: null,
    outside: [],
    outsideLabel: 'Spent by others, not received by the campaign',
    outsideNone: null,
    source: { text: 'Source: fec.gov', url: 'https://www.fec.gov/', testID: `${testID}-source` },
    testID,
    ...over,
  };
}
const FULL: Partial<MoneyHistoryEntryProps> = {
  amount: '$4,123,456',
  lines: ['Raised, in reports through Wednesday, September 30, 2026'],
  figures: [
    {
      id: 'small',
      label: 'Small donors',
      value: '$614,800',
      detail: '25% of the money from individuals',
      said: 'Small donors: $614,800, 25% of the money from individuals.',
    },
    { id: 'gifts', label: 'Itemized gifts', value: '9,480', said: 'Itemized gifts: 9,480.' },
    { id: 'average', label: 'Average gift', value: '$194.32', said: 'Average gift: $194.32.' },
  ],
  covered: 'This covers itemized gifts, from donors who gave more than $200.',
  outside: [INDEPENDENT],
};
const HEAD = {
  title: 'Every campaign on record',
  notes: [
    'A small donor is someone who gave $200 or less in total. The share is of the money from individuals.',
    "Each average is of the campaign's itemized gifts.",
    'Outside spending is spent by others, not received by the campaign.',
  ],
  showFewer: 'Show fewer',
};

export const STATES = {
  default: {
    ...HEAD,
    entries: [
      entry('default', 0, {
        ...FULL,
        office: {
          title: 'U.S. House, ZZ-06',
          href: '/office/zz-06',
          testID: 'gallery.money-history-default-0-office',
        },
      }),
      entry('default', 1, {
        outsideNone: 'Spending by others for this period could not be checked yet.',
      }),
    ],
    showAll: 'Show all 2 campaigns',
    toggleTestID: 'gallery.money-history-default-all',
    testID: 'gallery.money-history-default',
  },
  notKnown: {
    ...HEAD,
    notes: [],
    entries: [
      entry('not-known', 0, { amount: null, lines: ['The total raised is not known yet.'] }),
      entry('not-known', 1, {
        amount: null,
        lines: ['The campaign declared it would stay under $1,000.'],
      }),
    ],
    showAll: 'Show all 2 campaigns',
    toggleTestID: 'gallery.money-history-not-known-all',
    testID: 'gallery.money-history-not-known',
  },
  // The period the page shows in full is its head alone; a state's period is its own days.
  shownAbove: {
    ...HEAD,
    notes: [],
    entries: [
      entry('shown-above', 0, { lines: [], source: null, shownAbove: 'Shown above' }),
      entry('shown-above', 1, {
        heading: '2024 election year · Louisiana',
        amount: '$184,500',
        lines: ['Contributions reported'],
      }),
    ],
    showAll: 'Show all 2 campaigns',
    toggleTestID: 'gallery.money-history-shown-above-all',
    testID: 'gallery.money-history-shown-above',
  },
  many: {
    ...HEAD,
    notes: [],
    entries: [0, 1, 2, 3, 4, 5, 6].map((at) => entry('many', at, {})),
    showAll: 'Show all 7 campaigns',
    toggleTestID: 'gallery.money-history-many-all',
    testID: 'gallery.money-history-many',
  },
} as const satisfies Readonly<Record<string, MoneyHistoryProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
