import type { ColorToken } from '@/ui/tokens';

import type { CommitteeTotalsProps } from './committee-totals';
import type { MethodTableProps } from './method-table';
import type { InteractionPreviewState } from './pressable';

const known = (text: string): { text: string; about: false } => ({ text, about: false });
const UNKNOWN = { text: null, about: false } as const;

const REPORTED_COLUMNS = [
  { id: 'period', header: 'Period' },
  { id: 'line23', header: 'Contributions to committees', numeric: true },
  { id: 'line23Through', header: 'Through' },
  { id: 'independent', header: 'Independent spending', numeric: true },
  { id: 'independentThrough', header: 'Through' },
] as const satisfies MethodTableProps['columns'];
const SHOWN_COLUMNS = [
  { id: 'period', header: 'Period' },
  { id: 'kind', header: 'Kind' },
  { id: 'amount', header: 'Amount', numeric: true },
  { id: 'rows', header: 'Rows', numeric: true },
] as const satisfies MethodTableProps['columns'];
const REACH_COLUMNS = [
  { id: 'period', header: 'Period' },
  { id: 'kind', header: 'Kind' },
  { id: 'house', header: 'House', numeric: true },
  { id: 'senate', header: 'Senate', numeric: true },
] as const satisfies MethodTableProps['columns'];

const TITLE = 'Reported totals';
const REPORTED_CAPTION = 'As the committee reported';
const SHOWN_CAPTION = 'Rows shown here';
const REACH_CAPTION = 'Current officeholders with a row of $1,000 or more';
const NOTE = 'Counts of officeholders, by chamber. No names are listed here.';
const DIRECT = "A committee's own contribution";
const SUPPORTING = 'Independent spending, supporting';

/** The ids of the three tables of one state. */
function parts(state: string): CommitteeTotalsProps['partTestIDs'] {
  return {
    reported: `gallery.committee-totals-${state}-reported`,
    shown: `gallery.committee-totals-${state}-shown`,
    reach: `gallery.committee-totals-${state}-reach`,
  };
}

// Every amount, date and count here is invented.
export const STATES = {
  ready: {
    title: TITLE,
    reported: {
      caption: REPORTED_CAPTION,
      columns: REPORTED_COLUMNS,
      rows: [
        {
          id: '2026',
          cells: {
            period: known('2025-26'),
            line23: known('$455,000'),
            line23Through: known('Wednesday, September 30, 2026'),
            independent: known('$1,250,000'),
            independentThrough: known('Wednesday, October 14, 2026'),
          },
        },
        {
          id: '2024',
          cells: {
            period: known('2023-24'),
            line23: known('$388,000'),
            line23Through: known('Tuesday, December 31, 2024'),
            independent: known('$0'),
            independentThrough: known('Tuesday, December 31, 2024'),
          },
        },
      ],
      testID: 'gallery.committee-totals-ready-reported',
    },
    shown: {
      caption: SHOWN_CAPTION,
      columns: SHOWN_COLUMNS,
      rows: [
        {
          id: '2026-direct',
          cells: {
            period: known('2025-26'),
            kind: known(DIRECT),
            amount: known('$412,500'),
            rows: known('61'),
          },
        },
        {
          id: '2026-ie_support',
          cells: {
            period: known('2025-26'),
            kind: known(SUPPORTING),
            amount: known('$1,250,000'),
            rows: known('7'),
          },
        },
      ],
      testID: 'gallery.committee-totals-ready-shown',
    },
    reach: {
      caption: REACH_CAPTION,
      columns: REACH_COLUMNS,
      rows: [
        {
          id: '2026-direct',
          cells: {
            period: known('2025-26'),
            kind: known(DIRECT),
            house: known('52'),
            senate: known('9'),
          },
        },
        {
          id: '2026-ie_support',
          cells: {
            period: known('2025-26'),
            kind: known(SUPPORTING),
            house: known('5'),
            senate: known('6'),
          },
        },
      ],
      note: NOTE,
      testID: 'gallery.committee-totals-ready-reach',
    },
    partTestIDs: parts('ready'),
    testID: 'gallery.committee-totals-ready',
  },
  // A committee that reported no figure on either line: each is the unknown tag, never a zero.
  unknown: {
    title: TITLE,
    reported: {
      caption: REPORTED_CAPTION,
      columns: REPORTED_COLUMNS,
      rows: [
        {
          id: '2026',
          cells: {
            period: known('2025-26'),
            line23: UNKNOWN,
            line23Through: UNKNOWN,
            independent: UNKNOWN,
            independentThrough: UNKNOWN,
          },
        },
      ],
      testID: 'gallery.committee-totals-unknown-reported',
    },
    shown: {
      caption: SHOWN_CAPTION,
      columns: SHOWN_COLUMNS,
      rows: [
        {
          id: '2026-direct',
          cells: {
            period: known('2025-26'),
            kind: known(DIRECT),
            amount: known('$12,500'),
            rows: known('5'),
          },
        },
      ],
      testID: 'gallery.committee-totals-unknown-shown',
    },
    reach: {
      caption: REACH_CAPTION,
      columns: REACH_COLUMNS,
      rows: [
        {
          id: '2026-direct',
          cells: {
            period: known('2025-26'),
            kind: known(DIRECT),
            house: known('5'),
            senate: known('0'),
          },
        },
      ],
      note: NOTE,
      testID: 'gallery.committee-totals-unknown-reach',
    },
    partTestIDs: parts('unknown'),
    testID: 'gallery.committee-totals-unknown',
  },
  // No row was sent for any table: the block draws nothing.
  empty: {
    title: TITLE,
    reported: {
      caption: REPORTED_CAPTION,
      columns: REPORTED_COLUMNS,
      rows: [],
      testID: 'gallery.committee-totals-empty-reported',
    },
    shown: {
      caption: SHOWN_CAPTION,
      columns: SHOWN_COLUMNS,
      rows: [],
      testID: 'gallery.committee-totals-empty-shown',
    },
    reach: {
      caption: REACH_CAPTION,
      columns: REACH_COLUMNS,
      rows: [],
      note: NOTE,
      testID: 'gallery.committee-totals-empty-reach',
    },
    partTestIDs: parts('empty'),
    testID: 'gallery.committee-totals-empty',
  },
} as const satisfies Readonly<Record<string, CommitteeTotalsProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
