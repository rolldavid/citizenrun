import type { ColorToken } from '@/ui/tokens';

import type { ConversationRowProps } from './conversation-row';
import type { InteractionPreviewState } from './pressable';

// Every person here is invented: the reference set's names, and no real account.

const DANA = { image: null, name: 'Dana Okafor', handle: 'dana.okafor' } as const;
const RENEE = { image: null, name: 'Renee Castillo', handle: 'renee.castillo' } as const;

const READ = {
  person: DANA,
  preview: 'Bring ID and the filing form.',
  ageLabel: '3 h',
  unread: false,
  href: '/messages/fixture-conversation-dana',
} as const;

/** A name of 60 characters, a handle of 30 and a preview of 140. */
const LONG_NAME = 'Fixture Wilhelmina Bartholomew-Castellano of Pike Landing Co';
const LONG_HANDLE = 'fixture.wilhelmina.castellanos';
const LONG_PREVIEW = 'The clerk checks every line of the petition. '.repeat(4).slice(0, 140);

export const STATES = {
  read: { ...READ, testID: 'gallery.conversation-row-read' },
  unread: {
    ...READ,
    person: RENEE,
    preview: 'Are you thinking of running?',
    ageLabel: '12 min',
    unread: true,
    href: '/messages/fixture-conversation-renee',
    testID: 'gallery.conversation-row-unread',
  },
  muted: { ...READ, muted: true, testID: 'gallery.conversation-row-muted' },
  unreadMuted: {
    ...READ,
    unread: true,
    muted: true,
    testID: 'gallery.conversation-row-unread-muted',
  },
  // The person's own last message, worded by the caller.
  ownPreview: {
    ...READ,
    preview: 'You: Thanks. I will go to the clerk on Monday.',
    testID: 'gallery.conversation-row-own-preview',
  },
  photo: { ...READ, preview: 'Photo', testID: 'gallery.conversation-row-photo' },
  // The last message was removed: the row says so in its own words.
  removed: { ...READ, preview: null, testID: 'gallery.conversation-row-removed' },
  hidden: {
    ...READ,
    preview: 'Hidden message',
    unread: true,
    testID: 'gallery.conversation-row-hidden',
  },
  // A request whose text holds an address: it is drawn as text, and only the row is a link.
  requestWithLink: {
    ...READ,
    person: RENEE,
    preview: 'The form is at https://example.test/a',
    unread: true,
    href: '/messages/fixture-conversation-renee',
    testID: 'gallery.conversation-row-request-with-link',
  },
  // The open thread, in the list beside it.
  selected: { ...READ, selected: true, testID: 'gallery.conversation-row-selected' },
  selectedUnread: {
    ...READ,
    selected: true,
    unread: true,
    muted: true,
    testID: 'gallery.conversation-row-selected-unread',
  },
  noName: {
    ...READ,
    person: { image: null, name: null, handle: 'ward3.neighbor' },
    testID: 'gallery.conversation-row-no-name',
  },
  // Nothing wraps: the handle is cut first, then the name, and the preview ends in an ellipsis.
  longName: {
    ...READ,
    person: { image: null, name: LONG_NAME, handle: LONG_HANDLE },
    preview: LONG_PREVIEW,
    unread: true,
    testID: 'gallery.conversation-row-long-name',
  },
  pressed: { ...READ, testID: 'gallery.conversation-row-pressed' },
  focus: { ...READ, testID: 'gallery.conversation-row-focus' },
} as const satisfies Readonly<Record<string, ConversationRowProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {
  pressed: { pressed: true },
  focus: { focused: true },
};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
