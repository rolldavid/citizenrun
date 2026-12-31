import type { ColorToken } from '@/ui/tokens';

import type { InteractionPreviewState } from './pressable';
import type { VoteRowProps } from './vote-row';

const open = (): void => undefined;

// Every measure, body, party and program here is invented.
const RECEIPT = {
  label: 'More about this vote',
  accessibilityLabel: 'More about this vote',
  onPress: open,
};
const PARTIES = { text: 'Fixture Party A 12 yes, 14 no; Fixture Party B 19 yes, 4 no' };
// An invented title of 200 characters and an invented motion of 120.
const LONG_TITLE =
  'A fixture act to rename, renumber and restate the several fixture programs of State ZZ, to set the dates on which each of them starts and ends, and to say which fixture office keeps the record of each';
const LONG_MOTION =
  'On the motion to concur in the amendment of the Fixture House to the amendment of the Fixture Senate, as further amended';

// A vote on passage in a body whose votes are listed and not counted.
const LISTED = {
  measure: 'ZZ 101 "Fixture Roads Act"',
  meta: 'Tuesday, March 3, 2026 · Fixture Senate',
  motion: 'Motion: On passage',
  plainWords: null,
  vote: 'Voted yes',
  tally: '31 yes, 18 no. Result: Passed.',
  partyTallies: PARTIES,
  tags: [],
  markers: [],
  effect: null,
  outsideCount: null,
  provisionQuote: null,
  receipt: RECEIPT,
  focused: false,
} as const satisfies Omit<VoteRowProps, 'testID'>;

// The same vote in a body whose votes are counted.
const DIRECTED = {
  ...LISTED,
  effect: 'A measure that would expand fixture program A.',
} as const satisfies Omit<VoteRowProps, 'testID'>;

export const STATES = {
  listed: { ...LISTED, testID: 'gallery.vote-row-listed' },
  directed: { ...DIRECTED, testID: 'gallery.vote-row-directed' },
  // A point of order: the row says what a yes did, so it never reads as a vote on the measure.
  procedural: {
    ...DIRECTED,
    measure: 'ZZ 102 "Fixture Water Act"',
    motion: 'Motion: On the point of order',
    plainWords: 'A yes vote stopped this measure.',
    tally: '26 yes, 23 no. Result: Sustained.',
    outsideCount: 'Listed, not counted.',
    testID: 'gallery.vote-row-procedural',
  },
  lopsided: {
    ...DIRECTED,
    measure: 'ZZ 103 "Fixture Parks Act"',
    tally: '412 yes, 10 no. Result: Passed.',
    partyTallies: { text: 'Fixture Party A 205 yes, 6 no; Fixture Party B 207 yes, 4 no' },
    tags: [
      {
        label: 'Lopsided vote',
        spoken: 'Lopsided vote: fewer than 10% voted on the losing side.',
      },
    ],
    outsideCount: 'Listed, not counted: fewer than 10% voted on the losing side.',
    testID: 'gallery.vote-row-lopsided',
  },
  // Two kinds at once: a tag for each, and a sentence for neither.
  kinds: {
    ...LISTED,
    measure: 'ZZ 106 "Fixture Bridges Act"',
    motion: 'Motion: On the motion to proceed',
    tags: [
      { label: 'Procedural vote', spoken: 'A vote on procedure, not on the measure itself.' },
      {
        label: 'Lopsided vote',
        spoken: 'Lopsided vote: fewer than 10% voted on the losing side.',
      },
    ],
    tally: '46 yes, 3 no. Result: Agreed to.',
    partyTallies: null,
    testID: 'gallery.vote-row-kinds',
  },
  // Not voting is shown as recorded, in the same words and weight as any vote.
  notVoting: {
    ...DIRECTED,
    vote: 'Did not vote',
    testID: 'gallery.vote-row-not-voting',
  },
  // A larger or mixed bill: the provision that touches the topic is quoted, and nothing is counted.
  larger: {
    ...DIRECTED,
    measure: 'ZZ 104 "Fixture Budget Act"',
    markers: ['The text changed after this vote.'],
    outsideCount: 'Listed, not counted: this measure carries other provisions.',
    provisionQuote: '"Section 4 extends fixture program A through 2027."',
    testID: 'gallery.vote-row-larger',
  },
  // The roll call has no result.
  noResult: {
    ...LISTED,
    tally: null,
    testID: 'gallery.vote-row-no-result',
  },
  local: {
    ...LISTED,
    measure: 'FX 2026-0103 "An ordinance approving a fixture tax abatement"',
    meta: 'Tuesday, September 15, 2026 · Fixture City Council',
    motion: 'Motion: Adopt',
    tally: '7 yes, 0 no. Result: Adopted.',
    partyTallies: null,
    markers: ['Approved 7-0.'],
    testID: 'gallery.vote-row-local',
  },
  // The record does not say how each member voted: the vote says it is worked out, and never stands alone.
  workedOut: {
    ...LISTED,
    measure: 'FX 2026-0104 "An ordinance on fixture snow plows"',
    meta: 'Tuesday, September 15, 2026 · Fixture City Council',
    motion: 'Motion: Adopt',
    vote: 'Voted yes, worked out from the result',
    tally: 'Result: Adopted.',
    partyTallies: null,
    testID: 'gallery.vote-row-worked-out',
  },
  // Reached by a deep link. The gallery draws it at rest: focus moves once, where a screen mounts it.
  focused: { ...DIRECTED, focused: true, testID: 'gallery.vote-row-focused' },
  long: {
    ...DIRECTED,
    measure: `ZZ 105 "${LONG_TITLE}"`,
    motion: `Motion: ${LONG_MOTION}`,
    testID: 'gallery.vote-row-long',
  },
} as const satisfies Readonly<Record<string, VoteRowProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
