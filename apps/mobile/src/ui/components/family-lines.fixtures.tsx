import type { ColorToken } from '@/ui/tokens';

import type { FamilyLinesProps } from './family-lines';
import type { InteractionPreviewState } from './pressable';

const press = (): void => undefined;

// Every body and every program here is invented.
const REPORT = { label: 'Report a problem', onPress: press };
const SIDE_RULE_TEXT =
  'A vote is on this side when it is for a measure that would expand fixture program A or against a measure that would end fixture program A.';
const SIDE_RULE_LABEL = 'How a vote is placed on this side';
const FOR_LINE =
  'Voted for 7 of 9 contested measures that would expand fixture program A. (2023 to 2026, Fixture Senate)';
const PASSED_LINE = 'The Fixture Senate passed 6 of these 9.';
const SIDE_LINE = 'Taken together: 7 of 9 votes on the side of fixture program A.';

const ONE_DIRECTION = {
  body: null,
  figure: { text: '7 of 9', share: 7 / 9 },
  lines: [FOR_LINE, PASSED_LINE, SIDE_LINE],
  sideRule: { index: 2, text: SIDE_RULE_TEXT, label: SIDE_RULE_LABEL },
  underReview: false,
  report: REPORT,
} as const satisfies Omit<FamilyLinesProps, 'testID'>;

export const STATES = {
  oneDirection: { ...ONE_DIRECTION, testID: 'gallery.family-lines-one-direction' },
  // Measures in both directions, one of them decided on a motion to bring it to a vote.
  twoDirections: {
    ...ONE_DIRECTION,
    figure: { text: '8 of 10', share: 0.8 },
    lines: [
      'Voted for 5 of 6 contested measures that would expand fixture program A. (2023 to 2026, Fixture Senate)',
      'Voted for 1 of 4 contested measures that would end fixture program A. (2023 to 2026, Fixture Senate)',
      '1 of these was decided on a motion to bring the measure to a vote. A yes on that motion is counted as a vote for the measure.',
      'Taken together: 8 of 10 votes on the side of fixture program A.',
    ],
    sideRule: { index: 3, text: SIDE_RULE_TEXT, label: SIDE_RULE_LABEL },
    testID: 'gallery.family-lines-two-directions',
  },
  // The category is one more sentence, in the type of the others.
  withCategory: {
    ...ONE_DIRECTION,
    lines: [FOR_LINE, PASSED_LINE, SIDE_LINE, 'Votes: mostly for fixture program A.'],
    testID: 'gallery.family-lines-with-category',
  },
  tooFew: {
    ...ONE_DIRECTION,
    figure: { text: '2 of 3', share: 2 / 3 },
    lines: [
      'Voted for 2 of 3 contested measures that would expand fixture program A. (2025 to 2026, Fixture Senate)',
      'Taken together: 2 of 3 votes on the side of fixture program A.',
      'Too few counted votes for a category.',
    ],
    sideRule: { index: 1, text: SIDE_RULE_TEXT, label: SIDE_RULE_LABEL },
    testID: 'gallery.family-lines-too-few',
  },
  oneOrTwo: {
    ...ONE_DIRECTION,
    figure: null,
    lines: ['Counted votes: 2. They are listed below.'],
    sideRule: null,
    testID: 'gallery.family-lines-one-or-two',
  },
  listedOnly: {
    ...ONE_DIRECTION,
    figure: null,
    lines: ['No votes counted under our rules. 4 related votes are listed below.'],
    sideRule: null,
    testID: 'gallery.family-lines-listed-only',
  },
  sponsorship: {
    ...ONE_DIRECTION,
    figure: null,
    lines: ['Sponsored 3 measures that would expand fixture program A.'],
    sideRule: null,
    testID: 'gallery.family-lines-sponsorship',
  },
  // A held family: the notice in its place, with no rule to open and nothing to report.
  underReview: {
    body: null,
    figure: null,
    lines: ['Under review'],
    sideRule: null,
    underReview: true,
    report: null,
    testID: 'gallery.family-lines-under-review',
  },
  // A person with lines from more than one body: each family is named by its body. This one's
  // category reads the other way, in the same type.
  withBody: {
    ...ONE_DIRECTION,
    figure: { text: '2 of 9', share: 2 / 9 },
    body: 'Fixture House',
    lines: [
      'Voted for 2 of 9 contested measures that would expand fixture program A. (2023 to 2026, Fixture House)',
      'The Fixture House passed 6 of these 9.',
      'Taken together: 2 of 9 votes on the side of fixture program A.',
      'Votes: mostly against fixture program A.',
    ],
    testID: 'gallery.family-lines-with-body',
  },
} as const satisfies Readonly<Record<string, FamilyLinesProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
