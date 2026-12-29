import type { ColorToken } from '@/ui/tokens';

import type { ChatRowProps } from './chat-row';
import type { InteractionPreviewState } from './pressable';

// Every person, group and office here is invented.

const DISCUSSION = {
  picture: { kind: 'office', illustration: 'school-board' },
  detail: 'Discussion · Cedar Bend',
  title: 'School Board, District 3',
  preview: 'Lee · Is there an agenda yet?',
  time: '10:42 AM',
  unread: false,
  muted: null,
  href: '/messages/discussion/fixture-school',
} as const;

const DIRECT = {
  ...DISCUSSION,
  picture: { kind: 'person', image: null, name: 'Dana Okafor', handle: 'dana.okafor' },
  detail: 'Direct message',
  title: 'Dana Okafor',
  preview: 'Let us meet at the library.',
  time: '10:19 AM',
  href: '/messages/fixture-dana',
} as const;

const GROUP = {
  ...DISCUSSION,
  picture: { kind: 'group', name: 'Neighbors for Cedar Bend' },
  detail: 'Group',
  title: 'Neighbors for Cedar Bend',
  preview: 'Jo · I can bring copies.',
  time: '9:30 AM',
  href: '/messages/group/fixture-neighbors',
} as const;

/** A name of 60 characters and a preview of 140. */
const LONG_NAME = 'Fixture Wilhelmina Bartholomew-Castellano of Pike Landing Co';
const LONG_PREVIEW = 'The clerk checks every line of the petition. '.repeat(4).slice(0, 140);

export const STATES = {
  discussion: { ...DISCUSSION, testID: 'gallery.chat-row-discussion' },
  person: {
    ...DISCUSSION,
    picture: { kind: 'person', image: null, name: 'Lee Fixture', handle: null },
    detail: 'Discussion · Officeholder',
    title: 'Lee Fixture',
    preview: 'Start the conversation',
    time: 'Yesterday',
    testID: 'gallery.chat-row-person',
  },
  direct: { ...DIRECT, testID: 'gallery.chat-row-direct' },
  group: { ...GROUP, testID: 'gallery.chat-row-group' },
  unread: { ...GROUP, unread: true, testID: 'gallery.chat-row-unread' },
  muted: { ...DISCUSSION, muted: 'Muted', testID: 'gallery.chat-row-muted' },
  unreadMuted: {
    ...DIRECT,
    unread: true,
    muted: 'Muted',
    testID: 'gallery.chat-row-unread-muted',
  },
  // A text that holds an address: it is drawn as text, and only the row is a link.
  withLink: {
    ...DIRECT,
    preview: 'The form is at https://example.test/a',
    testID: 'gallery.chat-row-with-link',
  },
  // The open chat, in the list beside it.
  selected: { ...DISCUSSION, selected: true, testID: 'gallery.chat-row-selected' },
  selectedLetters: { ...GROUP, selected: true, testID: 'gallery.chat-row-selected-letters' },
  // The name wraps once; the kind and the preview end in an ellipsis.
  longName: {
    ...DISCUSSION,
    detail: `Discussion · ${LONG_NAME}`,
    title: LONG_NAME,
    preview: LONG_PREVIEW,
    time: 'Wednesday',
    unread: true,
    muted: 'Muted',
    testID: 'gallery.chat-row-long-name',
  },
  pressed: { ...DISCUSSION, testID: 'gallery.chat-row-pressed' },
  focus: { ...DISCUSSION, testID: 'gallery.chat-row-focus' },
} as const satisfies Readonly<Record<string, ChatRowProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {
  pressed: { pressed: true },
  focus: { focused: true },
};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
