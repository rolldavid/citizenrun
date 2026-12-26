import type { ColorToken } from '@/ui/tokens';

import type { TrackRecordProps } from './track-record';
import type { InteractionPreviewState } from './pressable';

// Every person, body and amount here is invented.
const VOTES = {
  label: 'Recorded votes',
  figure: '3,812',
  lines: [
    'U.S. House, 2019 to 2026',
    'Earlier office: Fixture House of Representatives, 2015 to 2018 · 1,204 votes',
  ],
};
const MONEY = {
  label: 'Raised',
  figure: '$4,123,456',
  lines: ['Federal, 2025-26', 'Reports through Wednesday, September 30, 2026'],
};
const NOT_KNOWN = {
  votes: { label: 'Recorded votes', figure: null, lines: [] },
  money: { label: 'Campaign money', figure: null, lines: [] },
};

export const STATES = {
  card: {
    label: 'Track record of Dana Fixture',
    votes: VOTES,
    money: {
      ...MONEY,
      lines: [
        ...MONEY.lines,
        'Of the money from individuals, 25% came from donors who gave $200 or less',
      ],
    },
    form: 'card',
    testID: 'gallery.track-record-card',
  },
  row: {
    label: 'Track record of Dana Fixture',
    votes: VOTES,
    money: MONEY,
    form: 'row',
    testID: 'gallery.track-record-row',
  },
  notKnown: {
    label: 'Track record of Lee Fixture',
    ...NOT_KNOWN,
    form: 'row',
    testID: 'gallery.track-record-not-known',
  },
  notKnownCard: {
    label: 'Track record of Lee Fixture',
    ...NOT_KNOWN,
    form: 'card',
    testID: 'gallery.track-record-not-known-card',
  },
  // Some of the votes are on file, not all.
  notComplete: {
    label: 'Track record of Lee Fixture',
    votes: {
      label: 'Recorded votes',
      figure: null,
      missing: 'not complete',
      lines: ['Fixture House of Representatives, 2023 to 2026'],
    },
    money: NOT_KNOWN.money,
    form: 'card',
    testID: 'gallery.track-record-not-complete',
  },
  // Funding is off for everyone: the votes stand alone.
  votesOnly: {
    label: 'Track record of Dana Fixture',
    votes: VOTES,
    money: null,
    form: 'row',
    testID: 'gallery.track-record-votes-only',
  },
} as const satisfies Readonly<Record<string, TrackRecordProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
