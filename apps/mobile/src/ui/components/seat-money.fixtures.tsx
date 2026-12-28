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
        text: 'Winner, Tue, Nov 5, 2024: www.fec.gov',
        url: 'https://www.fec.gov/data/candidate/H6ZZ00001/',
        testID: 'gallery.seat-money-default-source-0',
      },
    ],
    testID: 'gallery.seat-money-default',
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
