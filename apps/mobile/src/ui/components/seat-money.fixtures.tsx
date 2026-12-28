import type { ColorToken } from '@/ui/tokens';

import type { InteractionPreviewState } from './pressable';
import type { SeatMoneyProps } from './seat-money';

// Every person and amount here is invented.
export const STATES = {
  default: {
    line: 'The last winner spent $1.9M, the runner-up $850K',
    day: 'Election of Tue, Nov 5, 2024',
    groups: [
      {
        id: '2024-11-05',
        heading: 'Election of Tue, Nov 5, 2024',
        facts: [
          {
            id: 'winner-0',
            label: 'Winner',
            value: '$1,904,220',
            note: 'Carol Wynn. $10.42 spent for each vote',
          },
          {
            id: 'runner_up-1',
            label: 'Runner-up',
            value: '$850,410',
            note: 'Alexandria Montgomery-Featherstone. $5.10 spent for each vote',
          },
          { id: 'margin', label: 'Won by', value: '4.6%', note: 'Of all votes' },
        ],
      },
      {
        id: '2022-11-08',
        heading: 'Election of Tue, Nov 8, 2022',
        facts: [
          {
            id: 'winner-0',
            label: 'Winner',
            value: '$612,000',
            note: 'Carol Wynn. Raised; the spending is not known yet',
          },
        ],
      },
    ],
    lines: [],
    sources: [
      {
        text: 'Source: www.fec.gov',
        url: 'https://www.fec.gov/data/candidate/H6ZZ00001/',
        testID: 'gallery.seat-money-default-source-0',
      },
    ],
    testID: 'gallery.seat-money-default',
  },
  // No certified result says who won the newest race, and an earlier one was a tie.
  unproven: {
    line: 'Campaign money in the last races for this seat',
    day: null,
    groups: [
      {
        id: '2024-11-05-general',
        heading: 'Election of Tue, Nov 5, 2024',
        facts: [
          { id: 'campaign-0', label: 'Carol Wynn', value: '$1,904,220', note: 'Spent' },
          {
            id: 'campaign-1',
            label: 'Alexandria Montgomery-Featherstone',
            value: '$850,410',
            note: 'Spent',
          },
        ],
      },
      {
        id: '2023-03-07-special',
        heading: 'Special election of Tue, Mar 7, 2023',
        facts: [
          {
            id: 'winner-0',
            label: 'Winner',
            value: '$612,000',
            note: 'Carol Wynn. $4.10 spent for each vote',
          },
          { id: 'tie', label: 'Votes', value: 'A tie', note: 'Both received the same number' },
        ],
      },
    ],
    lines: [],
    sources: [],
    testID: 'gallery.seat-money-unproven',
  },
  // Only what one winner raised is on file.
  raisedOnly: {
    line: 'The last winner raised $86.3K',
    day: 'Election of Tue, Nov 5, 2024',
    groups: [
      {
        id: '2024-11-05',
        heading: 'Election of Tue, Nov 5, 2024',
        facts: [
          {
            id: 'winner-0',
            label: 'Winner',
            value: '$86,250',
            note: 'Raised; the spending is not known yet',
          },
        ],
      },
    ],
    lines: [],
    sources: [],
    testID: 'gallery.seat-money-raised-only',
  },
} as const satisfies Readonly<Record<string, SeatMoneyProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
