import type { ColorToken } from '@/ui/tokens';

import type { CommentRowProps } from './comment-row';
import type { InteractionPreviewState } from './pressable';

const press = (): void => undefined;

const DANA = {
  image: null,
  name: 'Dana Okafor',
  handle: 'dana.okafor',
  href: '/u/dana.okafor',
} as const;

const RENEE = {
  image: null,
  name: 'Renee Castillo',
  handle: 'renee.castillo',
  href: '/u/renee.castillo',
} as const;

/** A comment anybody can read, answer and act on. */
const LIVE = {
  author: DANA,
  body: 'Mill Road again tomorrow if anyone wants to come.',
  status: 'live',
  statusText: null,
  ageLabel: '3 h',
  isReply: false,
  onReply: press,
  replyLabel: 'Reply',
  onOpenMenu: press,
} as const;

/** A comment as long as one may be: 1,000 characters. */
const LONG_BODY = [
  'I went to all 4 of the Mill Road meetings this year and wrote down what was said at each one,',
  'because the minutes the county posts leave out most of the questions people asked from the floor.',
  'In March the engineer said the culvert under the bend would be replaced before the autumn rains.',
  'In May the answer was that the money had moved to the bridge on the river road instead of ours.',
  'In August nobody from the road department came, and the board said it would write them a letter.',
  'In October the letter had not been sent, and the bend flooded again the very week after that.',
  'Tomorrow is the last meeting before the budget vote, so it is the one that counts for next year.',
  'Bring a neighbor if you can, and bring photos of the water if you took any during the storm.',
  'I will be at the door from 5:30 pm with the sign-up sheet for the public comment time that night.',
  'At 3 minutes each, it is not much, but 20 of us saying the same thing is hard to leave out.',
  'See you there, and thank you for reading it.',
].join(' ');

export const STATES = {
  live: { ...LIVE, testID: 'gallery.comment-row-live' },
  // A web address a person wrote is a link.
  withLink: {
    ...LIVE,
    body: 'The route we walked is at https://example.test/route if you missed it.',
    ageLabel: '5 h',
    testID: 'gallery.comment-row-with-link',
  },
  // A reply: a smaller avatar, standing in once.
  reply: {
    ...LIVE,
    author: RENEE,
    body: 'I can come after 6 pm. Save me a clipboard.',
    ageLabel: '2 h',
    isReply: true,
    testID: 'gallery.comment-row-reply',
  },
  withReplies: {
    ...LIVE,
    repliesToggle: { label: 'View 3 more replies', onPress: press },
    testID: 'gallery.comment-row-with-replies',
  },
  // The author's own comment, waiting for review: its text, and why nobody else sees it yet.
  pending: {
    ...LIVE,
    author: { image: null, name: 'Jo Marsh', handle: 'jomarsh', href: '/u/jomarsh' },
    body: 'Count me in for Mill Road.',
    status: 'pending',
    statusText: 'Waiting for review. Only you can see it.',
    ageLabel: '1 min',
    onReply: null,
    testID: 'gallery.comment-row-pending',
  },
  // One quiet line, and never the text.
  held: {
    ...LIVE,
    body: null,
    status: 'held',
    statusText: 'Held for review. Only you can see this.',
    onReply: null,
    onOpenMenu: null,
    testID: 'gallery.comment-row-held',
  },
  removed: {
    ...LIVE,
    body: null,
    status: 'removed',
    statusText: 'This comment was removed.',
    onReply: null,
    onOpenMenu: null,
    testID: 'gallery.comment-row-removed',
  },
  // Nobody has set a name: the handle alone.
  noName: {
    ...LIVE,
    author: { ...DANA, name: null },
    testID: 'gallery.comment-row-no-name',
  },
  noMenu: { ...LIVE, onOpenMenu: null, testID: 'gallery.comment-row-no-menu' },
  long: { ...LIVE, body: LONG_BODY, testID: 'gallery.comment-row-long' },
} as const satisfies Readonly<Record<string, CommentRowProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
