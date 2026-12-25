import type { ColorToken } from '@/ui/tokens';

import { INDEPENDENT } from './outside-totals.fixtures';
import type { MoneyHistoryEntryProps, MoneyHistoryProps } from './money-history';
import type { InteractionPreviewState } from './pressable';

// Every campaign and amount here is invented.
function entry(
  state: string,
  at: number,
  over: Partial<MoneyHistoryEntryProps>,
): MoneyHistoryEntryProps {
  const testID = `gallery.money-history-${state}-${String(at)}`;
  return {
    id: String(at),
    heading: `${String(2025 - at * 2)}-${String(26 - at * 2)} · Federal`,
    amount: '$2,876,109',
    hasAmount: true,
    office: null,
    lines: ['Raised, in reports through Dec 31, 2024'],
    figures: [],
    covered: null,
    outside: [],
    outsideNone: null,
    source: { text: 'Source: fec.gov', url: 'https://www.fec.gov/', testID: `${testID}-source` },
    testID,
    ...over,
  };
}
const FULL: Partial<MoneyHistoryEntryProps> = {
  amount: '$4,123,456',
  lines: ['Raised, in reports through Sep 30, 2026'],
  figures: [
    {
      id: 'small',
      label: 'Small donors',
      value: '25.0%',
      said: 'Small donors: 25.0% of the money from individuals.',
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
    'Small donors gave $200 or less in total. Their share is of the money from individuals.',
    "Each average is of the campaign's itemized gifts.",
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
        hasAmount: false,
        amount: null,
        lines: ['Declared it would stay under $1,000.'],
      }),
    ],
    showAll: 'Show all 2 campaigns',
    toggleTestID: 'gallery.money-history-not-known-all',
    testID: 'gallery.money-history-not-known',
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
