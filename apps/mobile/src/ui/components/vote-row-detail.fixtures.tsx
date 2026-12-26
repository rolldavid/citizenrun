import type { ColorToken } from '@/ui/tokens';

import type { InteractionPreviewState } from './pressable';
import type { VoteRowDetailProps } from './vote-row-detail';

const press = (): void => undefined;
const follow = (): void => undefined;

// Every measure, body and page here is invented.
const QUOTE = {
  text: '"This act extends fixture program A to every county of State ZZ."',
  source: 'ZZ 101, section 2',
};
const MODEL_LINE = "Tagged by an AI model from the measure's own text. Check the source.";
const LINKS = [
  {
    id: 'source',
    label: 'Official record · clerk.example.org',
    host: 'clerk.example.org',
    url: 'https://clerk.example.org/votes/2026/101',
    href: null,
  },
  {
    id: 'measure',
    label: 'The measure and its labels',
    host: null,
    url: null,
    href: '/measures/zz-2025-zz-101-0a1b2c3d',
  },
] as const;
const REPORTS = [
  { id: 'report-vote', label: 'This vote is recorded wrongly', onPress: press },
  {
    id: 'report-label',
    label: 'The topic or direction of this measure is wrong',
    onPress: press,
  },
] as const;
const SHARE = { label: 'Copy link', onPress: press };

const TAGGED = {
  open: true,
  onClose: press,
  title: 'ZZ 101',
  quote: QUOTE,
  confidenceLine: MODEL_LINE,
  labelStatus: 'Not yet checked by a person',
  links: LINKS,
  onOpen: follow,
  reports: REPORTS,
  share: SHARE,
} as const satisfies Omit<VoteRowDetailProps, 'testID'>;

export const STATES = {
  // A label no person has checked yet.
  tagged: { ...TAGGED, testID: 'gallery.vote-row-detail-tagged' },
  // A label checked in the body's audit.
  audited: {
    ...TAGGED,
    labelStatus: "Checked in this body's audit",
    testID: 'gallery.vote-row-detail-audited',
  },
  // A row with no label showing: the links only, and nothing of a label to report.
  noLabel: {
    ...TAGGED,
    quote: null,
    confidenceLine: null,
    labelStatus: null,
    reports: [REPORTS[0]],
    testID: 'gallery.vote-row-detail-no-label',
  },
  // A vote worked out from the result: what the record leaves out, and what the vote rests on.
  workedOut: {
    ...TAGGED,
    quote: null,
    confidenceLine: null,
    labelStatus: null,
    workedOut:
      'The record does not say how each member voted. This vote is worked out from the result and who was present.',
    reports: [{ id: 'report-vote', label: 'This vote is wrong', onPress: press }],
    testID: 'gallery.vote-row-detail-worked-out',
  },
  // A reader with no session: one link to the correction form in place of the report controls.
  loggedOut: {
    ...TAGGED,
    reports: [
      { id: 'report-vote', label: 'Report a problem with the correction form', href: '/support' },
    ],
    testID: 'gallery.vote-row-detail-logged-out',
  },
} as const satisfies Readonly<Record<string, VoteRowDetailProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
