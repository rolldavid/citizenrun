import type { ColorToken } from '@/ui/tokens';

import type { MethodTableProps } from './method-table';
import type { InteractionPreviewState } from './pressable';

const known = (text: string): { text: string; about: false } => ({ text, about: false });

const COLUMNS = [
  { id: 'period', header: 'Period' },
  { id: 'kind', header: 'Kind' },
  { id: 'amount', header: 'Amount', numeric: true },
  { id: 'rows', header: 'Rows', numeric: true },
] as const satisfies MethodTableProps['columns'];

const CAPTION = 'Rows shown here';

// Every committee, amount and count here is invented.
const DIRECT = {
  period: known('2025-26'),
  kind: known("A committee's own contribution"),
  amount: known('$412,500'),
  rows: known('61'),
};
const SPENDING = {
  period: known('2025-26'),
  kind: known('Independent spending, supporting'),
  amount: known('$1,250,000'),
  rows: known('7'),
};
const EARLIER = {
  period: known('2023-24'),
  kind: known("A committee's own contribution"),
  amount: known('$388,000'),
  rows: known('58'),
};

export const STATES = {
  ready: {
    caption: CAPTION,
    columns: COLUMNS,
    rows: [
      { id: '2026-direct', cells: DIRECT },
      { id: '2026-ie-support', cells: SPENDING },
      { id: '2024-direct', cells: EARLIER },
    ],
    testID: 'gallery.method-table-ready',
  },
  // Two columns stay a table on a phone; each row opens a committee's page.
  withLinks: {
    caption: 'Payment platforms',
    columns: [
      { id: 'name', header: 'Name' },
      { id: 'basis', header: 'Basis' },
    ],
    rows: [
      {
        id: 'platform-one',
        cells: {
          name: known('Fixture Platform One'),
          basis: known('Registered as a conduit that passes on earmarked contributions.'),
        },
        href: '/committees/C00000005',
      },
      {
        id: 'platform-two',
        cells: {
          name: known('Fixture Platform Two'),
          basis: known('Registered as a conduit that passes on earmarked contributions.'),
        },
        href: '/committees/C00000006',
      },
    ],
    testID: 'gallery.method-table-with-links',
  },
  empty: {
    caption: CAPTION,
    columns: COLUMNS,
    rows: [],
    empty: 'No rows are shown for this committee.',
    testID: 'gallery.method-table-empty',
  },
  // A value nobody knows is the unknown tag, in a cell of words and in a cell of numbers.
  unknown: {
    caption: CAPTION,
    columns: COLUMNS,
    rows: [
      { id: '2026-direct', cells: { ...DIRECT, amount: { text: null, about: false } } },
      { id: '2026-ie-support', cells: { ...SPENDING, kind: { text: null, about: false } } },
    ],
    testID: 'gallery.method-table-unknown',
  },
  // An estimate reads "about".
  about: {
    caption: CAPTION,
    columns: COLUMNS,
    rows: [
      { id: '2026-direct', cells: { ...DIRECT, rows: { text: '61', about: true } } },
      { id: '2026-ie-support', cells: SPENDING },
    ],
    testID: 'gallery.method-table-about',
  },
} as const satisfies Readonly<Record<string, MethodTableProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
