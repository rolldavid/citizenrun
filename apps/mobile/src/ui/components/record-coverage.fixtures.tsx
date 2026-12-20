import type { ColorToken } from '@/ui/tokens';

import type { InteractionPreviewState } from './pressable';
import type { RecordCoverageProps } from './record-coverage';

// Each fixed state uses the same words for every holder of the office.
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
  documentsOnly: {
    text: 'This body publishes votes only as documents.',
    link: {
      label: "The body's minutes and votes page",
      url: 'https://fixturecounty.example.org/meetings/minutes',
    },
    testID: 'gallery.record-coverage-documents-only',
  },
  noRecordedVotes: {
    text: 'This office does not cast recorded votes.',
    link: null,
    testID: 'gallery.record-coverage-no-recorded-votes',
  },
  noCoveredOffice: {
    text: 'No votes in an office we cover.',
    link: null,
    testID: 'gallery.record-coverage-no-covered-office',
  },
} as const satisfies Readonly<Record<string, RecordCoverageProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
