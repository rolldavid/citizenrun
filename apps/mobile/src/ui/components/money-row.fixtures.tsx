import type { ColorToken } from '@/ui/tokens';

import type { MoneyRowProps } from './money-row';
import type { InteractionPreviewState } from './pressable';

const open = (): void => undefined;

// Every committee and every person here is invented.
const RECEIPT = {
  label: 'Filings · reports through Wednesday, September 30, 2026',
  accessibilityLabel: 'Filings · reports through Wednesday, September 30, 2026, for this row',
  onPress: open,
};
const DIRECT =
  'Fixture Committee A PAC gave $10,000 to Fixture for Congress in 2025-26, net of refunds and voided contributions.';
const LIMIT =
  'Fixture Committee A PAC is registered as a multicandidate committee, which may give a candidate $5,000 per election.';
// An invented committee name of 120 characters.
const LONG_COMMITTEE =
  'Fixture Committee for the Advancement of Longest Names in Wren County and the Surrounding Fixture Region of State ZZ PAC';

const STATE_ROW = 'Fixture Organization A $12,500 (6 contributions)';
const DATES = 'Tuesday, July 1, 2025 to Wednesday, December 31, 2025';
const FILED = {
  sideLine: null,
  notes: [],
  receipt: RECEIPT,
  underReview: false,
  focused: false,
};

export const STATES = {
  default: {
    name: 'Fixture Committee A PAC',
    figure: { text: '$10,000', share: null },
    line: DIRECT,
    sideLine: null,
    notes: [],
    receipt: RECEIPT,
    underReview: false,
    focused: false,
    testID: 'gallery.money-row-default',
  },
  withSideLine: {
    name: 'Fixture Committee A PAC',
    figure: { text: '$10,000', share: 1 },
    line: DIRECT,
    sideLine: LIMIT,
    notes: [],
    receipt: RECEIPT,
    underReview: false,
    focused: false,
    testID: 'gallery.money-row-with-side-line',
  },
  withNotes: {
    name: 'Fixture Committee A PAC',
    figure: { text: '$10,000', share: 0.4 },
    line: DIRECT,
    sideLine: LIMIT,
    notes: [
      'Fixture for Congress reported refunding $1,000 to Fixture Committee A PAC in 2025-26.',
      'Fixture Committee A PAC reported receiving a refund of $1,000 from Fixture for Congress in 2025-26.',
    ],
    receipt: RECEIPT,
    underReview: false,
    focused: false,
    testID: 'gallery.money-row-with-notes',
  },
  // A group this small shows no amount and no count, and has no comparison.
  smallGroup: {
    name: 'Fixture Committee C',
    figure: null,
    line: 'Individuals gave to Fixture for Congress in fewer than 5 contributions earmarked through Fixture Committee C, 2025-26. The amount is not shown for a group this small.',
    sideLine: null,
    notes: [],
    receipt: { ...RECEIPT, label: 'Filings' },
    underReview: false,
    focused: false,
    testID: 'gallery.money-row-small-group',
  },
  underFloor: {
    name: 'Fixture Committee D PAC',
    figure: null,
    line: 'Fixture Committee D PAC gave under $1,000 to Fixture for Congress in 2025-26.',
    sideLine: null,
    notes: [],
    receipt: RECEIPT,
    underReview: false,
    focused: false,
    testID: 'gallery.money-row-under-floor',
  },
  underReview: {
    name: null,
    figure: null,
    line: 'Under review',
    sideLine: null,
    notes: [],
    receipt: null,
    underReview: true,
    focused: false,
    testID: 'gallery.money-row-under-review',
  },
  // Reached by a deep link. The gallery draws it at rest: focus moves once, where a screen mounts it.
  focused: {
    name: 'Fixture Committee A PAC',
    figure: { text: '$10,000', share: 0.4 },
    line: DIRECT,
    sideLine: LIMIT,
    notes: [],
    receipt: RECEIPT,
    underReview: false,
    focused: true,
    testID: 'gallery.money-row-focused',
  },
  long: {
    name: LONG_COMMITTEE,
    figure: { text: '$12,345,678', share: 0.004 },
    line: `${LONG_COMMITTEE} gave $12,345,678 to Fixture for Congress in 2025-26, net of refunds and voided contributions.`,
    sideLine: `${LONG_COMMITTEE} is registered as a multicandidate committee, which may give a candidate $5,000 per election.`,
    notes: [],
    receipt: RECEIPT,
    underReview: false,
    focused: false,
    testID: 'gallery.money-row-long',
  },
  stateRow: {
    ...FILED,
    name: 'Fixture Organization A',
    figure: { text: '$12,500', share: 1 },
    line: STATE_ROW,
    testID: 'gallery.money-row-state-row',
  },
  stateIe: {
    ...FILED,
    name: 'Fixture Organization B',
    figure: { text: '$8,000', share: 0.64 },
    line: `Fixture Organization B reported spending $8,000 opposing Dana Fixture, ${DATES}. Independent spending is not a contribution to any candidate.`,
    testID: 'gallery.money-row-state-ie',
  },
  matchedByName: {
    ...FILED,
    name: 'Fixture Organization A',
    figure: { text: '$12,500', share: null },
    line: STATE_ROW,
    notes: ['Matched to this person by name, office and district.'],
    testID: 'gallery.money-row-matched-by-name',
  },
  bundled: {
    ...FILED,
    name: 'Fixture Committee A PAC',
    figure: { text: '$42,000', share: null },
    line: `Fixture for Congress reported that Fixture Committee A PAC forwarded, or was credited with, $42,000 in contributions to it, ${DATES} (FEC Form 3L). Amounts of $23,300 or less in a period are not reported.`,
    testID: 'gallery.money-row-bundled',
  },
  bundledPeople: {
    ...FILED,
    name: null,
    figure: null,
    line: `Fixture for Congress reported $175,000 bundled by 7 registered lobbyists, ${DATES} (FEC Form 3L).`,
    testID: 'gallery.money-row-bundled-people',
  },
  bundledPeopleSmall: {
    ...FILED,
    name: null,
    figure: null,
    line: `Fixture for Congress reported contributions bundled by fewer than 5 registered lobbyists, ${DATES} (FEC Form 3L).`,
    receipt: { label: 'Filings', accessibilityLabel: 'Filings, for this row', onPress: open },
    testID: 'gallery.money-row-bundled-people-small',
  },
} as const satisfies Readonly<Record<string, MoneyRowProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
