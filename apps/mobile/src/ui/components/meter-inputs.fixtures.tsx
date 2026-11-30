import type { ColorToken } from '@/ui/tokens';

import type { MeterInputsProps } from './meter-inputs';
import type { InteractionPreviewState } from './pressable';

const press = (): void => undefined;

const INPUTS = [
  {
    id: 'contest',
    sentence: 'Nobody filed against the holder in 2023.',
    unknownLabel: 'Who ran last time',
    source: 'wrencounty.example. Checked Mon, Nov 9.',
  },
  {
    id: 'margin',
    sentence: 'About 2,100 votes won it last time.',
    unknownLabel: 'Margin last time',
    source: 'wrencounty.example. Checked Mon, Nov 9.',
  },
  {
    id: 'filing',
    sentence: '$50 to file. No signatures needed.',
    unknownLabel: 'Cost to file',
    source: 'elections.fixture-state.example. Checked Mon, Oct 12.',
  },
] as const;

/** What the Ease score of the office page is worked out from: three known inputs and one unknown. */
const EASE_INPUTS = [
  {
    id: 'contest',
    sentence: 'Nobody filed against the holder in 2023.',
    unknownLabel: 'Who ran last time',
    source: 'Fixture Wren County Clerk, 2023 results.',
  },
  {
    id: 'margin',
    sentence: 'About 2,100 votes won it last time. 14,800 people are registered.',
    unknownLabel: 'Votes last time',
    source: 'Fixture Wren County Clerk, 2023 results.',
  },
  {
    id: 'filing',
    sentence: '$50 to file. No signatures needed.',
    unknownLabel: 'Cost to file',
    source: 'State election code. Checked Mon, Oct 12.',
  },
  {
    id: 'running',
    sentence: null,
    unknownLabel: 'Is the holder running again?',
    source: null,
  },
] as const;

export const STATES = {
  known: { inputs: INPUTS, testID: 'gallery.meter-inputs-known' },
  // An input nobody knows: its name and the unknown tag, with no source line.
  unknown: {
    inputs: [{ id: 'margin', sentence: null, unknownLabel: 'Margin last time', source: null }],
    testID: 'gallery.meter-inputs-unknown',
  },
  // A known input whose proof has no source address: the sentence alone.
  knownNoSource: {
    inputs: [
      {
        id: 'population',
        sentence: 'About 14,800 people live here.',
        unknownLabel: 'People who live here',
        source: null,
      },
    ],
    testID: 'gallery.meter-inputs-known-no-source',
  },
  // The words of the source row say the confidence, so no mark is drawn before them.
  withSourceLink: {
    inputs: INPUTS,
    sourceLink: {
      confidence: null,
      text: 'Low confidence · Sources',
      onPress: press,
      testID: 'gallery.meter-inputs-with-source-link-source',
    },
    testID: 'gallery.meter-inputs-with-source-link',
  },
  // The Ease inputs of an office, as the office page shows them, with one input nobody knows.
  easeInputs: { inputs: EASE_INPUTS, testID: 'gallery.meter-inputs-ease-inputs' },
  // Low confidence: the source row that closes the panel says so first.
  easeInputsLow: {
    inputs: EASE_INPUTS,
    sourceLink: {
      confidence: 'low',
      text: 'Low confidence · Sources',
      onPress: press,
      testID: 'gallery.meter-inputs-ease-inputs-low-source',
    },
    testID: 'gallery.meter-inputs-ease-inputs-low',
  },
  impactInputs: {
    inputs: [
      {
        id: 'power',
        sentence: 'This office decides rent rules in Fixture Alder.',
        unknownLabel: 'What the office decides',
        source: 'Fixture Alder city charter. Checked Mon, Oct 12.',
      },
      {
        id: 'shared',
        sentence: 'It shares that power with the city council.',
        unknownLabel: 'Who shares the power',
        source: 'Fixture Alder city charter. Checked Mon, Oct 12.',
      },
      {
        id: 'term',
        sentence: 'The term is 4 years.',
        unknownLabel: 'Length of the term',
        source: 'State election code. Checked Mon, Oct 12.',
      },
    ],
    testID: 'gallery.meter-inputs-impact-inputs',
  },
} as const satisfies Readonly<Record<string, MeterInputsProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
