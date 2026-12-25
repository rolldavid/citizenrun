import type { ColorToken } from '@/ui/tokens';

import {
  FIXTURE_CAUTION,
  FIXTURE_CHROME_STRINGS,
  FIXTURE_DEADLINES,
} from './__fixtures__/feed-chrome';
import type { DeadlineLedgerProps } from './deadline-ledger';
import type { InteractionPreviewState } from './pressable';

const TITLE = FIXTURE_CHROME_STRINGS.deadlines;

export const STATES = {
  // The nearest 3, as Home's right column shows them.
  threeRows: {
    title: TITLE,
    items: FIXTURE_DEADLINES.slice(0, 3),
    caution: FIXTURE_CAUTION,
    testID: 'gallery.deadline-ledger-three-rows',
  },
  fiveRows: {
    title: TITLE,
    items: FIXTURE_DEADLINES.slice(0, 5),
    caution: FIXTURE_CAUTION,
    testID: 'gallery.deadline-ledger-five-rows',
  },
  // The nearest leads as the featured card, and counts among the five.
  led: {
    title: TITLE,
    items: FIXTURE_DEADLINES,
    lead: true,
    caution: FIXTURE_CAUTION,
    testID: 'gallery.deadline-ledger-led',
  },
  // One more than the ledger draws: the last is left out.
  sixGiven: {
    title: TITLE,
    items: FIXTURE_DEADLINES,
    caution: FIXTURE_CAUTION,
    testID: 'gallery.deadline-ledger-six-given',
  },
  // Filing closes tomorrow.
  oneDay: {
    title: TITLE,
    items: [
      {
        id: 'fixture-city-council-ward-3',
        daysLeft: 1,
        unit: 'day',
        office: 'City Council Ward 3',
        line: 'Alder · closes Mon, Nov 16',
        href: '/office/fixture-city-council-ward-3',
      },
    ],
    caution: FIXTURE_CAUTION,
    testID: 'gallery.deadline-ledger-one-day',
  },
  // Filing closes today: the word alone, with no number.
  today: {
    title: TITLE,
    items: [
      {
        id: 'fixture-city-council-ward-3',
        daysLeft: 0,
        unit: 'Today',
        office: 'City Council Ward 3',
        line: 'Alder · closes Sun, Nov 15',
        href: '/office/fixture-city-council-ward-3',
      },
    ],
    caution: FIXTURE_CAUTION,
    testID: 'gallery.deadline-ledger-today',
  },
  // A long office and a long place: both wrap beside the count, and neither is cut.
  longNames: {
    title: TITLE,
    items: [
      {
        id: 'fixture-irrigation-district-seat-4',
        daysLeft: 124,
        unit: 'days',
        office: 'Riverbend Irrigation and Flood Control District Board of Directors Seat 4',
        line: 'Riverbend Irrigation and Flood Control District · closes Fri, Mar 19, 2027',
        href: '/office/fixture-irrigation-district-seat-4',
      },
      ...FIXTURE_DEADLINES.slice(1, 2),
    ],
    caution: FIXTURE_CAUTION,
    testID: 'gallery.deadline-ledger-long-names',
  },
} as const satisfies Readonly<Record<string, DeadlineLedgerProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
