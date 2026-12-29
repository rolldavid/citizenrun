import type { ColorToken } from '@/ui/tokens';

import type { FactTileProps } from './fact-tile';
import type { InteractionPreviewState } from './pressable';

export const STATES = {
  plain: {
    label: 'Term',
    icon: 'calendar',
    value: { text: '4 years', about: false },
    valueRole: 'heading',
    line: 'Next election Tue, Nov 3, 2026',
  },
  numeral: {
    label: 'Votes to win',
    icon: 'people',
    value: { text: '2,100', about: false },
    valueRole: 'numeral',
    line: 'The winner in 2022',
  },
  estimate: {
    label: 'Pays',
    icon: 'coins',
    value: { text: '$48,000 a year', about: true },
    valueRole: 'heading',
    line: 'From the 2025 county budget',
  },
  unknown: {
    label: 'Pays',
    icon: 'coins',
    value: { text: null, about: false },
    valueRole: 'heading',
    line: 'No source lists the pay',
  },
  noIcon: {
    label: 'Seats up',
    value: { text: '3 of 7', about: false },
    valueRole: 'heading',
    line: null,
  },
  wide: {
    label: 'Where',
    icon: 'pin',
    value: { text: 'Wren County, District 4', about: false },
    valueRole: 'heading',
    line: 'Elected by the whole district',
    form: 'wide',
  },
  // The one large figure of a section.
  wash: {
    label: 'Pays',
    icon: 'coins',
    value: { text: '$48,000', about: false },
    valueRole: 'numeral',
    line: 'A year, from the 2025 county budget',
    form: 'wash',
  },
  // The closing date with its count: the days never stand without the date.
  split: {
    label: 'Filing closes',
    icon: 'clock',
    value: { text: 'Fri, Nov 20', about: false },
    valueRole: 'heading',
    line: 'At 5:00 pm Pacific',
    form: 'split',
    daysLeft: { count: '12', words: 'days left' },
  },
  long: {
    label: 'What the office controls',
    icon: 'info',
    value: { text: 'Property assessments, appeals and the county roll', about: false },
    valueRole: 'heading',
    line: 'From the county charter, section 12, as amended in 2019',
  },
  // The most the law allows, when the pay itself is not known: the small words, then the figure.
  upTo: {
    label: 'Pays',
    icon: 'coins',
    value: { text: '$12,000', about: false },
    valueRole: 'numeral',
    line: 'A year, the most the law allows',
    form: 'wash',
    qualifier: 'upTo',
  },
  // The least the law allows, when neither the pay nor its maximum is known.
  atLeast: {
    label: 'Pays',
    icon: 'coins',
    value: { text: '$30,000', about: false },
    valueRole: 'numeral',
    line: 'A year, the least the law allows',
    form: 'wash',
    qualifier: 'atLeast',
  },
  // One of the page's first two facts.
  lead: {
    label: 'Term',
    icon: 'calendar',
    value: { text: '4 years', about: false },
    valueRole: 'numeral',
    line: 'State code',
    form: 'lead',
  },
} as const satisfies Readonly<Record<string, FactTileProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
