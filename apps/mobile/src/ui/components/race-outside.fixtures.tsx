import type { ColorToken } from '@/ui/tokens';

import { INDEPENDENT, MEMBERS } from './outside-totals.fixtures';
import type { RaceOutsidePerson, RaceOutsideProps } from './race-outside';
import type { InteractionPreviewState } from './pressable';

// Every person and amount here is invented.
function person(state: string, at: number, over: Partial<RaceOutsidePerson>): RaceOutsidePerson {
  return {
    id: String(at),
    name: `Fixture Candidate ${String(at + 1)}`,
    href: `/c/fixture-candidate-${String(at + 1)}`,
    kinds: [],
    line: null,
    unknown: false,
    first: true,
    testID: `gallery.race-outside-${state}-${String(at)}`,
    ...over,
  };
}
const HEAD = {
  title: 'Outside spending',
  note: 'What others spent for or against the people in this race. Their campaigns did not receive it.',
  notKnown: null,
  under: [],
  hasMore: false,
  unnamed: null,
  showAll: 'Show all 3 people',
  showFewer: 'Show fewer',
};
const TOTALS = {
  label: 'Independent spending in the race (2025-26)',
  figures: [
    { id: 'support', label: 'For', value: '$1,243,500', said: 'For: $1,243,500.' },
    { id: 'oppose', label: 'Against', value: '$1,291,250', said: 'Against: $1,291,250.' },
  ],
  lines: ['Counted for 2 of 3 candidates. The rest are not known yet.'],
  source: {
    text: 'Source: fec.gov',
    url: 'https://www.fec.gov/data/elections/',
    testID: 'gallery.race-outside-source',
  },
};
const NONE =
  "No independent spending naming Fixture Candidate 2 appears in the FEC's processed data or its 24- and 48-hour notices through Wednesday, September 30, 2026. Reports the FEC has not yet processed are not included.";

export const STATES = {
  default: {
    ...HEAD,
    totals: TOTALS,
    people: [
      person('default', 0, { kinds: [INDEPENDENT, MEMBERS] }),
      person('default', 1, { line: NONE }),
      person('default', 2, { unknown: true, href: null }),
    ],
    toggleTestID: 'gallery.race-outside-default-all',
    testID: 'gallery.race-outside-default',
  },
  short: {
    ...HEAD,
    totals: TOTALS,
    people: [
      person('short', 0, { kinds: [INDEPENDENT] }),
      person('short', 1, { line: NONE, first: false }),
      person('short', 2, { unknown: true, first: false }),
    ],
    under: [
      'Not known yet: Fixture Candidate 3.',
      'No independent spending appears for the 1 other person so far.',
    ],
    hasMore: true,
    unnamed: '4 more people in this race are not known yet.',
    toggleTestID: 'gallery.race-outside-short-all',
    testID: 'gallery.race-outside-short',
  },
  notKnown: {
    ...HEAD,
    notKnown: 'Outside spending in this race is not known yet.',
    coverageLink: {
      text: 'Where campaign money is covered',
      url: '/how-we-count#places',
      inApp: true,
      testID: 'gallery.race-outside-not-known-covered',
    },
    totals: null,
    people: [],
    toggleTestID: 'gallery.race-outside-not-known-all',
    testID: 'gallery.race-outside-not-known',
  },
} as const satisfies Readonly<Record<string, RaceOutsideProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
