import type { ColorToken } from '@/ui/tokens';

import type { InteractionPreviewState } from './pressable';
import type { RaceMoneyPerson, RaceMoneyProps } from './race-money';

// Every person and amount here is invented.
type Dollars = { raised: number; spent: number | null; cash: number | null };

function short(dollars: number): string {
  if (dollars >= 1_000_000) return `$${String(Math.round(dollars / 100_000) / 10)}M`;
  return dollars >= 10_000 ? `$${String(Math.round(dollars / 1_000))}K` : exact(dollars);
}

function exact(dollars: number): string {
  return `$${dollars.toLocaleString('en-US')}`;
}

function person(
  state: string,
  at: number,
  name: string,
  dollars: Dollars | null,
  most: number,
  over: Partial<RaceMoneyPerson> = {},
): RaceMoneyPerson {
  const testID = `gallery.race-money-${state}-${String(at)}`;
  if (dollars === null) {
    const words = over.words ?? 'Not known yet';
    return {
      id: String(at),
      name,
      marks: [],
      day: null,
      raised: null,
      beside: [],
      words,
      said: `${name}. ${words}.`,
      detail: null,
      testID,
      ...over,
    };
  }
  const { raised, spent, cash } = dollars;
  const beside = [
    ...(spent === null ? [] : [{ id: 'spent' as const, text: `Spent ${short(spent)}` }]),
    ...(cash === null ? [] : [{ id: 'cash' as const, text: `Cash ${short(cash)}` }]),
  ];
  return {
    id: String(at),
    name,
    marks: [],
    day: null,
    raised: { value: short(raised), share: raised / most },
    beside,
    words: null,
    said: `${name}. Raised ${exact(raised)}. ${beside.map(({ text }) => `${text}.`).join(' ')}`,
    detail: {
      groups: [
        {
          id: 'totals',
          heading: null,
          facts: [
            { id: 'raised', label: 'Raised', value: exact(raised) },
            { id: 'spent', label: 'Spent', value: spent === null ? null : exact(spent) },
            { id: 'cash', label: 'Cash on hand', value: cash === null ? null : exact(cash) },
          ],
        },
        {
          id: 'from',
          heading: 'Where it came from',
          facts: [
            { id: 'committees', label: 'Committees', value: '21%', note: 'Of the total' },
            {
              id: 'small',
              label: 'Small donors',
              value: '34%',
              note: 'Of the money from individuals',
            },
          ],
        },
        {
          id: 'own',
          heading: 'Own money',
          facts: [
            { id: 'given', label: 'Gifts', value: '$25,000' },
            { id: 'lent', label: 'Loans', value: '$0' },
          ],
        },
      ],
      lines: [],
      sources: [
        {
          text: 'Source: www.fec.gov',
          url: 'https://www.fec.gov/data/candidate/H6ZZ00001/',
          testID: `${testID}-source`,
        },
      ],
      link: {
        label: 'See funding',
        said: `See funding of ${name}`,
        href: '/c/fixture-candidate/funding',
      },
    },
    testID,
    ...over,
  };
}

const HEAD = {
  title: 'Campaign money',
  note: 'Raised in 2025-26, in reports through Wed, Sep 30, 2026',
  notKnown: null,
  under: [],
  first: 5,
  showFewer: 'Show fewer',
} as const;
const HOLDER = { marks: ['Holds the seat'] };
const EARLIER = { day: 'Only through Tue, Jun 30, 2026' };
const TOP = 4_282_500;
const MOST = 9_420_000;

export const STATES = {
  default: {
    ...HEAD,
    people: [
      person(
        'default',
        0,
        'Dana Fixture',
        { raised: TOP, spent: 3_204_118, cash: 1_078_382 },
        TOP,
        HOLDER,
      ),
      person(
        'default',
        1,
        'Robin Example-Sample',
        { raised: 1_910_340, spent: 1_650_000, cash: 260_340 },
        TOP,
      ),
      person('default', 2, 'Sam Placeholder', { raised: 86_250, spent: 80_120, cash: 6_130 }, TOP),
      person('default', 3, 'Alex Specimen', null, TOP),
    ],
    showAll: 'Show all 4 people',
    testID: 'gallery.race-money-default',
  },
  // Ten people, long names, reports of different days, reported zeros and people nobody filed for.
  ten: {
    ...HEAD,
    people: [
      person(
        'ten',
        0,
        'Maximiliana Fixture-Montgomery Albright III',
        { raised: MOST, spent: 7_800_500, cash: 1_619_500 },
        MOST,
        HOLDER,
      ),
      person(
        'ten',
        1,
        'Bartholomew Example-Featherstonehaugh',
        { raised: 6_105_200, spent: 6_300_900, cash: 204_300 },
        MOST,
      ),
      person(
        'ten',
        2,
        'Casey Sample',
        { raised: 2_010_000, spent: 1_500_000, cash: 510_000 },
        MOST,
        EARLIER,
      ),
      person(
        'ten',
        3,
        'Devon Specimen',
        { raised: 640_300, spent: null, cash: null },
        MOST,
        EARLIER,
      ),
      person(
        'ten',
        4,
        'Emerson Placeholder',
        { raised: 98_400, spent: 75_000, cash: 23_400 },
        MOST,
      ),
      person('ten', 5, 'Frankie Fixture', { raised: 12_300, spent: 9_100, cash: 3_200 }, MOST),
      person('ten', 6, 'Gray Example', { raised: 850, spent: 850, cash: 0 }, MOST),
      person('ten', 7, 'Harper Sample', null, MOST, {
        words: 'Reported no money raised or spent',
      }),
      person('ten', 8, 'Indigo Specimen', null, MOST),
      person('ten', 9, 'Jules Placeholder', null, MOST, { words: 'Not known yet' }),
    ],
    showAll: 'Show all 10 people',
    testID: 'gallery.race-money-ten',
  },
  // A sum of two campaigns, someone who no longer runs, and reasons why there is no amount.
  truth: {
    ...HEAD,
    people: [
      person(
        'truth',
        0,
        'Dana Fixture',
        { raised: 5_000_000, spent: 1_000_000, cash: 4_000_000 },
        5_000_000,
      ),
      person(
        'truth',
        1,
        'Robin Example',
        { raised: 1_250_000, spent: null, cash: null },
        5_000_000,
        {
          day: 'The day of the report is not known',
        },
      ),
      person('truth', 2, 'Sam Placeholder', null, 5_000_000, {
        words: '2 campaigns together: $6.5M',
        detail: {
          groups: [
            {
              id: 'totals',
              heading: null,
              facts: [
                {
                  id: 'together',
                  label: 'Raised, 2025-26',
                  value: '$6,500,000',
                  note: '2 campaigns together',
                },
              ],
            },
          ],
          lines: ['Money moved from one to another may be counted twice.'],
          sources: [],
          link: null,
        },
      }),
      person('truth', 3, 'Alex Specimen', null, 5_000_000, {
        words: 'The law asks for no report from this office.',
      }),
      person(
        'truth',
        4,
        'Casey Sample',
        { raised: 900_000, spent: 850_000, cash: null },
        5_000_000,
        {
          marks: ['No longer running'],
          raised: { value: '$900K', share: null },
        },
      ),
    ],
    showAll: 'Show all 5 people',
    testID: 'gallery.race-money-truth',
  },
  // One person alone, and spending and cash that nobody knows yet of anyone.
  alone: {
    ...HEAD,
    people: [
      person('alone', 0, 'Dana Fixture', { raised: 512_300, spent: null, cash: null }, 512_300, {
        ...HOLDER,
        raised: { value: '$512K', share: null },
      }),
    ],
    under: ['What was spent and what is left are not known yet.'],
    showAll: '',
    testID: 'gallery.race-money-alone',
  },
  notKnown: {
    ...HEAD,
    note: null,
    notKnown: 'What the campaigns in this race raised is not known yet.',
    coverageLink: {
      text: 'Where campaign money is covered',
      url: '/how-we-count#places',
      inApp: true,
      testID: 'gallery.race-money-not-known-covered',
    },
    people: [],
    showAll: '',
    testID: 'gallery.race-money-not-known',
  },
} as const satisfies Readonly<Record<string, RaceMoneyProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
