import type { ColorToken } from '@/ui/tokens';

import type { FactTileProps } from './fact-tile';
import { STATES as PROOFS } from './field-proof-sheet.fixtures';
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
  pressable: {
    label: 'Term',
    icon: 'calendar',
    value: { text: '4 years', about: false },
    valueRole: 'heading',
    line: 'Next election Tue, Nov 3, 2026',
    onPress: () => undefined,
    testID: 'gallery.fact-tile-pressable',
  },
  hovered: {
    label: 'Term',
    icon: 'calendar',
    value: { text: '4 years', about: false },
    valueRole: 'heading',
    line: 'Next election Tue, Nov 3, 2026',
    onPress: () => undefined,
    testID: 'gallery.fact-tile-hovered',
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
  // A value that was worked out: one caption says from what, and the tile opens its footing.
  derived: {
    label: 'Holder since',
    icon: 'calendar',
    value: { text: '2025', about: false },
    valueRole: 'heading',
    line: null,
    mark: { kind: 'derived', text: 'From the 2024 result.' },
    proof: PROOFS.derived.proof,
    testID: 'gallery.fact-tile-derived',
  },
  // Sources that differ: the tile keeps the value it was sent, and the caption says they differ.
  disputed: {
    label: 'Pays',
    icon: 'coins',
    value: { text: '$52,900 a year', about: false },
    valueRole: 'heading',
    line: 'From the 2026 county budget',
    mark: { kind: 'disputed', text: 'Sources differ.' },
    proof: PROOFS.disputed.proof,
    testID: 'gallery.fact-tile-disputed',
  },
  // A value past its freshness target keeps its place and its color, and says when it was checked.
  stale: {
    label: 'Hours',
    icon: 'clock',
    value: { text: '20 a week', about: false },
    valueRole: 'heading',
    line: null,
    mark: { kind: 'stale', text: 'Last confirmed Mon, Mar 2.' },
    proof: PROOFS.stale.proof,
    testID: 'gallery.fact-tile-stale',
  },
  // A sourced value: the whole tile opens its footing, and nothing on it says so.
  withProof: {
    label: 'Pays',
    icon: 'coins',
    value: { text: '$52,900 a year', about: false },
    valueRole: 'heading',
    line: 'From the 2026 county budget',
    proof: PROOFS.single.proof,
    testID: 'gallery.fact-tile-with-proof',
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

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {
  hovered: { hovered: true },
};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
