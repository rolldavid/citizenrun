import type { ReactElement } from 'react';

import type { ColorToken } from '@/ui/tokens';

import { AVATAR_PHOTO_FIXTURE } from './__fixtures__/avatar-photo';
import { Button } from './button';
import { FollowButton } from './follow-button';
import type { PersonRowProps } from './person-row';
import type { InteractionPreviewState } from './pressable';

/** The small button a row carries as its action. */
function follow(subject: string, testID: string, following = false): ReactElement {
  return (
    <FollowButton
      following={following}
      onToggle={() => undefined}
      size="sm"
      subject={subject}
      itemKey="fixture-person"
      testID={testID}
    />
  );
}

/** An account in a list of accounts: the name, the handle, and the way to follow it. */
const ACCOUNT = {
  image: null,
  name: 'Renee Castillo',
  handle: 'renee.castillo',
  line: null,
  tag: null,
  href: '/u/renee.castillo',
} as const;

export const STATES = {
  holder: {
    image: AVATAR_PHOTO_FIXTURE,
    name: 'Carol Wynn',
    handle: null,
    line: 'Holder since 2019',
    tag: { label: 'Independent', variant: 'outline' },
    action: null,
    href: '/dev/gallery',
    testID: 'gallery.person-row-holder',
  },
  withAction: {
    image: null,
    name: 'Dana Okafor',
    handle: 'dana_okafor',
    line: 'Running for Fixture Alder City Council',
    tag: null,
    action: follow('Dana Okafor', 'gallery.person-row-with-action-follow'),
    href: '/dev/gallery',
    testID: 'gallery.person-row-with-action',
  },
  // With an action at the right, the tag moves in front of the line.
  tagAndAction: {
    image: AVATAR_PHOTO_FIXTURE,
    name: 'Luis Marrero',
    handle: 'luis_marrero',
    line: 'Filed Thu, Nov 12',
    tag: { label: 'Filed', variant: 'solid' },
    action: follow('Luis Marrero', 'gallery.person-row-tag-and-action-follow'),
    href: '/dev/gallery',
    testID: 'gallery.person-row-tag-and-action',
  },
  // No photo is the usual case: the initials.
  noPhoto: {
    image: null,
    name: 'Tasha Whitfield',
    handle: null,
    line: 'Says she is running',
    tag: { label: 'Not verified', variant: 'outline' },
    action: null,
    href: '/dev/gallery',
    testID: 'gallery.person-row-no-photo',
  },
  // A director known from a roster alone has no page to open.
  notALink: {
    image: null,
    name: 'Tasha Whitfield',
    handle: null,
    line: 'Director, Fixture Wren County Water Board',
    tag: null,
    action: null,
    href: null,
    testID: 'gallery.person-row-not-a-link',
  },
  handleOnly: {
    image: null,
    name: null,
    handle: 'dana_okafor',
    line: null,
    tag: null,
    action: null,
    href: '/dev/gallery',
    testID: 'gallery.person-row-handle-only',
  },
  longName: {
    image: null,
    name: 'Fixture Maria Guadalupe Hernandez Castellanos de la Fuente',
    handle: null,
    line: 'Holder since 2019',
    tag: { label: 'Independent', variant: 'outline' },
    action: null,
    href: '/dev/gallery',
    testID: 'gallery.person-row-long-name',
  },
  account: {
    ...ACCOUNT,
    action: follow('Renee Castillo', 'gallery.person-row-account-follow'),
    testID: 'gallery.person-row-account',
  },
  accountFollowing: {
    ...ACCOUNT,
    action: follow('Renee Castillo', 'gallery.person-row-account-following-follow', true),
    testID: 'gallery.person-row-account-following',
  },
  // Nobody has set a name: the handle alone, as it is written.
  accountHandleOnly: {
    ...ACCOUNT,
    name: null,
    action: follow('@renee.castillo', 'gallery.person-row-account-handle-only-follow'),
    testID: 'gallery.person-row-account-handle-only',
  },
  accountWithLine: {
    ...ACCOUNT,
    line: 'Follows you',
    action: follow('Renee Castillo', 'gallery.person-row-account-with-line-follow'),
    testID: 'gallery.person-row-account-with-line',
  },
  // A blocked account's page cannot be opened: the row is no link, and the button undoes the block.
  accountBlocked: {
    ...ACCOUNT,
    href: null,
    action: (
      <Button
        variant="secondary"
        size="sm"
        label="Unblock"
        onPress={() => undefined}
        testID="gallery.person-row-account-blocked-unblock"
      />
    ),
    testID: 'gallery.person-row-account-blocked',
  },
  // The longest handle and a name of fifty characters.
  accountLongHandle: {
    ...ACCOUNT,
    name: 'Fixture Riverbend Neighbors for the Mill Road Bend',
    handle: 'riverbend_waterboard',
    href: '/u/riverbend_waterboard',
    action: follow(
      'Fixture Riverbend Neighbors for the Mill Road Bend',
      'gallery.person-row-account-long-handle-follow',
    ),
    testID: 'gallery.person-row-account-long-handle',
  },
  // A holder of a partisan seat: the party as a word in a neutral tag, never a color.
  partyTag: {
    image: AVATAR_PHOTO_FIXTURE,
    name: 'Carol Wynn',
    handle: null,
    line: 'Holder since 2019',
    tag: null,
    tags: [{ text: 'Democratic', variant: 'neutral' }],
    action: null,
    href: '/dev/gallery',
    testID: 'gallery.person-row-party-tag',
  },
  // A seat on a nonpartisan ballot says so, whatever the holder's own party.
  nonpartisan: {
    image: null,
    name: 'Ada Ferreira',
    handle: null,
    line: 'Holder since 2021',
    tag: null,
    tags: [{ text: 'Nonpartisan', variant: 'neutral' }],
    action: null,
    href: '/dev/gallery',
    testID: 'gallery.person-row-nonpartisan',
  },
  // What the holder does inside the body they sit in, under the name.
  duty: {
    image: null,
    name: 'Ada Ferreira',
    handle: null,
    duty: 'Vice president · Chair of the Budget Committee',
    line: 'Seat 2 · Holder since 2021',
    tag: null,
    tags: [{ text: 'Nonpartisan', variant: 'neutral' }],
    action: null,
    href: '/dev/gallery',
    testID: 'gallery.person-row-duty',
  },
  // A partisan seat whose holder's party no source gives: the dashed tag, said once.
  partyUnknown: {
    image: null,
    name: 'Dana Okafor',
    handle: null,
    line: 'Holder since 2023',
    tag: null,
    tags: [{ text: 'Party not known yet', variant: 'unknown' }],
    action: null,
    href: '/dev/gallery',
    testID: 'gallery.person-row-party-unknown',
  },
  // Two sources that differ: both words, each its own tag, and the caption. Nothing picks one.
  partyConflict: {
    image: null,
    name: 'Ben Holloway',
    handle: null,
    line: 'Holder since 2019',
    tag: null,
    tags: [
      { text: 'Democratic', variant: 'neutral' },
      { text: 'Independent', variant: 'neutral' },
    ],
    note: 'Sources differ on party.',
    action: null,
    href: '/dev/gallery',
    testID: 'gallery.person-row-party-conflict',
  },
  // A candidate on two party lines: the parties share one tag, in ballot order.
  fusion: {
    image: AVATAR_PHOTO_FIXTURE,
    name: 'Luis Marrero',
    handle: null,
    line: 'Filed Thu, Nov 12',
    tag: null,
    tags: [{ text: 'Democratic, Working families', variant: 'neutral' }],
    action: null,
    href: '/dev/gallery',
    testID: 'gallery.person-row-fusion',
  },
  // A candidate: the filing status first, then the party.
  statusAndParty: {
    image: null,
    name: 'Tasha Whitfield',
    handle: null,
    line: 'Filed Thu, Nov 12',
    tag: null,
    tags: [
      { text: 'Filed', variant: 'solid' },
      { text: 'Republican', variant: 'neutral' },
    ],
    action: null,
    href: '/dev/gallery',
    testID: 'gallery.person-row-status-and-party',
  },
} as const satisfies Readonly<Record<string, PersonRowProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
