import type { ColorToken } from '@/ui/tokens';

import type { InteractionPreviewState } from './pressable';
import type { RecordCoverageProps } from './record-coverage';

// The four fixed states a person's record can be in; no body is named.
export const STATES = {
  noVotesYet: {
    text: 'No votes in this office yet.',
    link: null,
    testID: 'gallery.record-coverage-no-votes-yet',
  },
  incomplete: {
    text: "This member's vote data is incomplete.",
    link: null,
    testID: 'gallery.record-coverage-incomplete',
  },
  noVoteData: {
    text: 'No vote data for this body yet: The body publishes no roll calls online.',
    link: null,
    testID: 'gallery.record-coverage-no-vote-data',
  },
  noCoveredOffice: {
    text: 'No votes in an office we cover.',
    link: null,
    testID: 'gallery.record-coverage-no-covered-office',
  },
} as const satisfies Readonly<Record<string, RecordCoverageProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
