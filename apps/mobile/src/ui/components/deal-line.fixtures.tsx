import type { ColorToken } from '@/ui/tokens';

import type { DealLineProps } from './deal-line';
import type { InteractionPreviewState } from './pressable';

const press = (): void => undefined;

/** The four parts of a deal, each with the figure it underlines. */
const FOUR_PARTS = [
  { id: 'pay', text: 'Pays $52,900 a year.', figure: '$52,900', onPress: press },
  { id: 'hours', text: 'About 20 hours a week.', figure: '20 hours', onPress: press },
  {
    id: 'impact',
    text: 'High impact on Property taxes.',
    figure: 'High impact',
    onPress: press,
  },
  { id: 'votes', text: 'About 2,100 votes win it.', figure: '2,100', onPress: press },
] as const;

export const STATES = {
  payHours: {
    parts: [
      { id: 'pay', text: 'Pays $52,900 a year.', figure: '$52,900', onPress: press },
      { id: 'hours', text: 'About 20 hours a week.', figure: '20 hours', onPress: press },
    ],
    testID: 'gallery.deal-line-pay-hours',
  },
  payOnly: {
    parts: [{ id: 'pay', text: 'Pays $52,900 a year.', figure: '$52,900', onPress: press }],
    testID: 'gallery.deal-line-pay-only',
  },
  // A part whose value nobody knows is plain text: it opens nothing.
  unknown: {
    parts: [
      { id: 'pay', text: 'Pay not known yet.' },
      { id: 'hours', text: 'Hours not known yet.' },
    ],
    testID: 'gallery.deal-line-unknown',
  },
  about: {
    parts: [{ id: 'pay', text: 'Pays about $52,900 a year.', figure: '$52,900', onPress: press }],
    testID: 'gallery.deal-line-about',
  },
  // Four sentences: five lines on the smallest phone.
  long: {
    parts: [
      {
        id: 'pay',
        text: 'Pays $52,941 a year plus benefits.',
        figure: '$52,941',
        onPress: press,
      },
      { id: 'hours', text: 'About 20 hours a week.', figure: '20 hours', onPress: press },
      { id: 'impact', text: 'High impact on Rent and housing costs.' },
      { id: 'votes', text: 'About 2,100 votes win it.', figure: '2,100 votes', onPress: press },
    ],
    testID: 'gallery.deal-line-long',
  },
  // The full deal: pay, hours, impact and votes, each opening its inputs.
  fourParts: {
    parts: FOUR_PARTS,
    testID: 'gallery.deal-line-four-parts',
  },
  // No impact is plain: there is nothing to open.
  impactNone: {
    parts: [{ id: 'impact', text: 'No impact on your issues.' }],
    testID: 'gallery.deal-line-impact-none',
  },
  votesUnknown: {
    parts: [{ id: 'votes', text: 'Votes to win not known yet.' }],
    testID: 'gallery.deal-line-votes-unknown',
  },
  // An issue name of 40 characters: six lines on the smallest phone.
  fourPartsLong: {
    parts: [
      FOUR_PARTS[0],
      FOUR_PARTS[1],
      {
        id: 'impact',
        text: 'High impact on Fixture water rights and irrigation laws.',
        figure: 'High impact',
        onPress: press,
      },
      FOUR_PARTS[3],
    ],
    testID: 'gallery.deal-line-four-parts-long',
  },
} as const satisfies Readonly<Record<string, DealLineProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
