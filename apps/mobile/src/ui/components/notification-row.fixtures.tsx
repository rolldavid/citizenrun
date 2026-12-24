import type { ColorToken } from '@/ui/tokens';

import { AVATAR_PHOTO_FIXTURE } from './__fixtures__/avatar-photo';
import { Button } from './button';
import type { NotificationRowProps } from './notification-row';
import type { InteractionPreviewState } from './pressable';
import { Text } from './text';

const DANA = { image: AVATAR_PHOTO_FIXTURE, name: 'Dana Okafor', handle: 'danaokafor' } as const;
const LUIS = { image: null, name: 'Luis Ortega', handle: 'luisortega' } as const;

const OFFICE = '/office/county-treasurer';
const RUN_PLAN = '/office/county-treasurer/run';
const AGE = '2:14 pm';

const DECLARED = "@danaokafor says they're running for County Treasurer. Not verified.";
const GROUPED =
  "@danaokafor and 3 other people say they're running for County Treasurer. Not verified.";
const DEADLINE = 'Filing for County Treasurer closes Fri, Nov 27.';
const EXPORT_READY = 'Your data export is ready. Download it from Settings within 24 hours.';
const CHANGED = 'The filing details for County Treasurer changed. Check your run plan.';
const CLAIM = 'Someone filed for County Treasurer. Is this you?';
const LONG_REST =
  ", who has lived on Alder Street in Fixture Wren County since the spring of 2009 and works nights at the county hospital, says they're running for County Treasurer in the general election this November. Not verified.";

/** A sentence with the handle that opens it in the strong face, as a screen nests it. */
function named(rest: string): NotificationRowProps['text'] {
  return (
    <>
      <Text role="bodyStrong">@danaokafor</Text>
      {rest}
    </>
  );
}

/** A small button beside a row or under a notice; it does nothing here. */
function action(label: string, testID: string): NonNullable<NotificationRowProps['action']> {
  return (
    <Button variant="secondary" size="sm" label={label} onPress={() => undefined} testID={testID} />
  );
}

const READ = {
  leading: { kind: 'avatar', ...DANA },
  text: named(" says they're running for County Treasurer. Not verified."),
  accessibleText: DECLARED,
  ageLabel: AGE,
  unread: false,
  href: OFFICE,
} as const;

const PINNED = {
  leading: { kind: 'office', illustration: 'county-treasurer' },
  text: CHANGED,
  accessibleText: CHANGED,
  ageLabel: 'Thu, Nov 12, 2:14 pm',
  unread: false,
  pinned: true,
  href: RUN_PLAN,
} as const;

export const STATES = {
  read: { ...READ, testID: 'gallery.notification-row-read' },
  unread: { ...READ, unread: true, testID: 'gallery.notification-row-unread' },
  // Several people at once: two avatars and one sentence.
  grouped: {
    ...READ,
    leading: { kind: 'avatars', people: [DANA, LUIS] },
    text: named(" and 3 other people say they're running for County Treasurer. Not verified."),
    accessibleText: GROUPED,
    testID: 'gallery.notification-row-grouped',
  },
  deadline: {
    leading: { kind: 'office', illustration: 'county-treasurer' },
    text: DEADLINE,
    accessibleText: DEADLINE,
    ageLabel: '9:00 am',
    unread: true,
    href: RUN_PLAN,
    testID: 'gallery.notification-row-deadline',
  },
  accountNotice: {
    leading: { kind: 'icon', icon: 'info' },
    text: EXPORT_READY,
    accessibleText: EXPORT_READY,
    ageLabel: AGE,
    unread: false,
    href: '/settings',
    testID: 'gallery.notification-row-account-notice',
  },
  // A changed deadline stays first until it is opened: a notice with the pin, no age and no dot.
  pinned: { ...PINNED, testID: 'gallery.notification-row-pinned' },
  pinnedUnread: { ...PINNED, unread: true, testID: 'gallery.notification-row-pinned-unread' },
  pinnedWithAction: {
    ...PINNED,
    text: CLAIM,
    accessibleText: CLAIM,
    unread: true,
    action: action('This is me', 'gallery.notification-row-pinned-with-action-action'),
    href: OFFICE,
    testID: 'gallery.notification-row-pinned-with-action',
  },
  withAction: {
    ...READ,
    text: named(' followed you.'),
    accessibleText: '@danaokafor followed you.',
    action: action('Follow', 'gallery.notification-row-with-action-action'),
    href: '/u/danaokafor',
    testID: 'gallery.notification-row-with-action',
  },
  // About a post: its picture stands at the row's end.
  withThumb: {
    ...READ,
    text: named(' liked your post.'),
    accessibleText: '@danaokafor liked your post.',
    unread: true,
    thumb: AVATAR_PHOTO_FIXTURE,
    href: '/post/fixture-post',
    testID: 'gallery.notification-row-with-thumb',
  },
  noLink: { ...READ, href: null, testID: 'gallery.notification-row-no-link' },
  // A press is reported before the address is followed; here it does nothing.
  withPress: { ...READ, onPress: () => undefined, testID: 'gallery.notification-row-with-press' },
  // Longer than three lines on a phone: the sentence is cut there.
  longText: {
    ...READ,
    text: named(LONG_REST),
    accessibleText: `@danaokafor${LONG_REST}`,
    testID: 'gallery.notification-row-long-text',
  },
  noPhoto: {
    ...READ,
    leading: { kind: 'avatar', ...LUIS },
    testID: 'gallery.notification-row-no-photo',
  },
} as const satisfies Readonly<Record<string, NotificationRowProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
