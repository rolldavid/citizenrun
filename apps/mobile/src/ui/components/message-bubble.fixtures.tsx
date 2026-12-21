import type { ColorToken } from '@/ui/tokens';

import type { MessageBubbleProps, ThreadStampProps } from './message-bubble';
import { OfficeTile } from './office-tile';
import type { InteractionPreviewState } from './pressable';
import { SharedItemCard } from './shared-item-card';

// Every person, place and office here is invented: the reference set's names, and no real account.

const press = (): void => undefined;

/** A flat 4 by 5 placeholder and a flat square one, written out here: no picture is fetched. */
const PORTRAIT_PHOTO =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAQAAAAFCAIAAADtz9qMAAAAEElEQVR42mOo6l4ARwxkcAAqdyDlcsZ4EQAAAABJRU5ErkJggg==';
const SQUARE_PHOTO =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAAEElEQVR42mNY0F0FRwzEcQCu0hpRMVdFYgAAAABJRU5ErkJggg==';

const PORTRAIT = {
  key: 'fixture-message-photo-portrait',
  url: PORTRAIT_PHOTO,
  width: 1080,
  height: 1350,
  blurhash: null,
  alt: 'Photo from Dana Okafor',
} as const;
const SQUARE = {
  key: 'fixture-message-photo-square',
  url: SQUARE_PHOTO,
  width: 1080,
  height: 1080,
  blurhash: null,
  alt: 'Photo from you',
} as const;

/** The office a message shares, as its row card. */
const officeCard = (testID: string): MessageBubbleProps['shared'] => (
  <SharedItemCard
    kind="office"
    leading={<OfficeTile illustration="city-council" size="lg" decorative={true} />}
    title="City Council, Ward 3"
    lines={['Fixture City of Alder, ZZ · open seat', 'Pays $18,400 · closes Fri, Nov 20']}
    href="/office/fixture-city-council-ward-3"
    testID={testID}
  />
);

const THEIRS = {
  side: 'theirs',
  state: 'sent',
  text: 'Hi Jo. I saw you bookmarked Ward 3. Are you thinking of running?',
  photo: null,
  shared: null,
  linksClickable: true,
  statusText: null,
  accessibilityLabel:
    'Dana Okafor: Hi Jo. I saw you bookmarked Ward 3. Are you thinking of running? 4:12 PM.',
} as const;

const YOURS = {
  ...THEIRS,
  side: 'yours',
  text: 'Thinking about it. How many signatures did you need?',
  accessibilityLabel: 'You: Thinking about it. How many signatures did you need? 4:14 PM.',
} as const;

const WITH_LINK =
  'The form is at https://example.test/filing and the old page was http://example.test/old';

/** A message of 2,000 characters, the most one holds. */
const LONG_TEXT = 'The clerk checks every line. '.repeat(70).slice(0, 2000);

export const STATES = {
  theirsSent: {
    ...THEIRS,
    enterKey: 'fixture-message-theirs-sent',
    testID: 'gallery.message-bubble-theirs-sent',
  },
  yoursSent: {
    ...YOURS,
    enterKey: 'fixture-message-yours-sent',
    testID: 'gallery.message-bubble-yours-sent',
  },
  // Drawn at full strength the moment it is sent, with one quiet word under it.
  pending: {
    ...YOURS,
    state: 'pending',
    accessibilityLabel: 'You: Thinking about it. How many signatures did you need? Sending.',
    enterKey: 'fixture-message-pending',
    testID: 'gallery.message-bubble-pending',
  },
  failed: {
    ...YOURS,
    state: 'failed',
    statusText: 'Not sent. Check your connection.',
    onRetry: press,
    onDiscard: press,
    accessibilityLabel:
      'You: Thinking about it. How many signatures did you need? Not sent. Check your connection.',
    enterKey: 'fixture-message-failed',
    testID: 'gallery.message-bubble-failed',
  },
  // The sender's photo is being made ready: a skeleton of its shape.
  processing: {
    ...YOURS,
    state: 'processing',
    text: null,
    accessibilityLabel: 'You: Photo. Processing.',
    enterKey: 'fixture-message-processing',
    testID: 'gallery.message-bubble-processing',
  },
  // Only the sender sees it: the other person never learns of it.
  blocked: {
    ...YOURS,
    state: 'blocked',
    text: null,
    statusText: 'This photo could not be sent.',
    accessibilityLabel: 'You: This photo could not be sent.',
    enterKey: 'fixture-message-blocked',
    testID: 'gallery.message-bubble-blocked',
  },
  removedTheirs: {
    ...THEIRS,
    state: 'removed',
    text: null,
    statusText: 'Message removed',
    accessibilityLabel: 'Dana Okafor: Message removed. 4:12 PM.',
    enterKey: 'fixture-message-removed-theirs',
    testID: 'gallery.message-bubble-removed-theirs',
  },
  removedYours: {
    ...YOURS,
    state: 'removed',
    text: null,
    statusText: 'Message removed',
    accessibilityLabel: 'You: Message removed. 4:14 PM.',
    enterKey: 'fixture-message-removed-yours',
    testID: 'gallery.message-bubble-removed-yours',
  },
  // A hidden message of a request: its words are not drawn until the person asks.
  collapsed: {
    ...THEIRS,
    state: 'collapsed',
    statusText: 'Hidden message',
    linksClickable: false,
    onReveal: press,
    onBlock: press,
    onReport: press,
    accessibilityLabel: 'Renee Castillo: Hidden message. 4:12 PM.',
    enterKey: 'fixture-message-collapsed',
    testID: 'gallery.message-bubble-collapsed',
  },
  photoTheirs: {
    ...THEIRS,
    text: null,
    photo: PORTRAIT,
    accessibilityLabel: 'Dana Okafor: Photo. 4:12 PM.',
    enterKey: 'fixture-message-photo-theirs',
    testID: 'gallery.message-bubble-photo-theirs',
  },
  photoYours: {
    ...YOURS,
    text: null,
    photo: SQUARE,
    accessibilityLabel: 'You: Photo. 4:14 PM.',
    enterKey: 'fixture-message-photo-yours',
    testID: 'gallery.message-bubble-photo-yours',
  },
  // The words sent with a photo are a bubble under it.
  photoWithText: {
    ...THEIRS,
    text: 'The line at the clerk this morning.',
    photo: PORTRAIT,
    accessibilityLabel: 'Dana Okafor: Photo. The line at the clerk this morning. 4:12 PM.',
    enterKey: 'fixture-message-photo-with-text',
    testID: 'gallery.message-bubble-photo-with-text',
  },
  sharedOffice: {
    ...THEIRS,
    text: null,
    shared: officeCard('gallery.message-bubble-shared-office-card'),
    accessibilityLabel: 'Dana Okafor shared an office: City Council, Ward 3. 4:12 PM.',
    enterKey: 'fixture-message-shared-office',
    testID: 'gallery.message-bubble-shared-office',
  },
  sharedWithText: {
    ...THEIRS,
    text: '85, and the clerk checks every line. Start here:',
    shared: officeCard('gallery.message-bubble-shared-with-text-card'),
    accessibilityLabel:
      'Dana Okafor shared an office: City Council, Ward 3. 85, and the clerk checks every line. Start here: 4:12 PM.',
    enterKey: 'fixture-message-shared-with-text',
    testID: 'gallery.message-bubble-shared-with-text',
  },
  // An https address is a link; an http one stays text.
  linksClickable: {
    ...THEIRS,
    text: WITH_LINK,
    accessibilityLabel: `Dana Okafor: ${WITH_LINK}. 4:12 PM.`,
    enterKey: 'fixture-message-links-clickable',
    testID: 'gallery.message-bubble-links-clickable',
  },
  linksClickableYours: {
    ...YOURS,
    text: WITH_LINK,
    accessibilityLabel: `You: ${WITH_LINK}. 4:14 PM.`,
    enterKey: 'fixture-message-links-clickable-yours',
    testID: 'gallery.message-bubble-links-clickable-yours',
  },
  // Inside a request nothing in the text can be pressed.
  linksPlain: {
    ...THEIRS,
    text: WITH_LINK,
    linksClickable: false,
    accessibilityLabel: `Renee Castillo: ${WITH_LINK}. 4:12 PM.`,
    enterKey: 'fixture-message-links-plain',
    testID: 'gallery.message-bubble-links-plain',
  },
  longText: {
    ...THEIRS,
    text: LONG_TEXT,
    accessibilityLabel: `Dana Okafor: ${LONG_TEXT} 4:12 PM.`,
    enterKey: 'fixture-message-long-text',
    testID: 'gallery.message-bubble-long-text',
  },
  // A message that arrives while the thread is open rises into place once.
  enterSent: {
    ...YOURS,
    enter: 'sent',
    enterKey: 'fixture-message-enter-sent',
    testID: 'gallery.message-bubble-enter-sent',
  },
  enterIncoming: {
    ...THEIRS,
    enter: 'incoming',
    enterKey: 'fixture-message-enter-incoming',
    testID: 'gallery.message-bubble-enter-incoming',
  },
  // The more button shows under a pointer and with the keyboard on it.
  withMenu: {
    ...THEIRS,
    onOpenMenu: press,
    enterKey: 'fixture-message-with-menu',
    testID: 'gallery.message-bubble-with-menu',
  },
} as const satisfies Readonly<Record<string, MessageBubbleProps>>;

export const THREAD_STAMP_STATES = {
  dayStamp: { text: 'Today, 4:12 PM', align: 'center', testID: 'gallery.thread-stamp-day-stamp' },
  seen: { text: 'Seen', align: 'end', testID: 'gallery.thread-stamp-seen' },
} as const satisfies Readonly<Record<string, ThreadStampProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {
  withMenu: { hovered: true },
};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
