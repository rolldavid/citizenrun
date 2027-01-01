import type { ReactElement } from 'react';

import type { ColorToken } from '@/ui/tokens';

import { AVATAR_PHOTO_FIXTURE } from './__fixtures__/avatar-photo';
import { FIXTURE_PHOTO_1X1 } from './__fixtures__/media';
import { Button } from './button';
import { FollowButton } from './follow-button';
import { IconButton } from './icon-button';
import type { InteractionPreviewState } from './pressable';
import type { ProfileHeaderProps } from './profile-header';
import { Tag } from './tag';

const BLANK = {
  image: null,
  tag: null,
  bio: null,
  link: null,
  stats: [],
  actions: [],
  notice: null,
} as const;

/** The viewer's own account: no photo yet, its figures, and the ways into editing and settings. */
const OWN = {
  ...BLANK,
  name: 'Jo Marsh',
  handle: 'jomarsh',
  bio: 'Alder. Night shift, day questions.',
} as const;

/** The own profile's two buttons; they do nothing here. */
function own(testID: string): ProfileHeaderProps['actions'] {
  return [
    <Button
      key="edit"
      variant="secondary"
      label="Edit profile"
      onPress={() => undefined}
      testID={`${testID}-edit`}
    />,
    <Button
      key="settings"
      variant="secondary"
      icon="settings"
      label="Settings"
      onPress={() => undefined}
      testID={`${testID}-settings`}
    />,
  ];
}

/** Another person's account: the handle, a bio with a link in it, the link and the counts. */
const USER = {
  ...BLANK,
  name: 'Renee Castillo',
  handle: 'renee.castillo',
  bio: 'Riverbend. Water board meetings, every one. https://example.test/riverbend',
  link: { href: 'https://example.test/', domain: 'example.test' },
  stats: [
    { id: 'posts', count: '4', word: 'posts', text: '4 posts' },
    {
      id: 'followers',
      count: '31',
      word: 'followers',
      text: '31 followers',
      href: '/u/renee.castillo/followers',
    },
    {
      id: 'following',
      count: '58',
      word: 'following',
      text: '58 following',
      href: '/u/renee.castillo/following',
    },
  ],
} as const;

/** The account's follow button; it does nothing here. */
function follow(following: boolean, testID: string): ProfileHeaderProps['actions'] {
  return [
    <FollowButton
      key="follow"
      following={following}
      onToggle={() => undefined}
      emphasis="lead"
      subject="Renee Castillo"
      itemKey="fixture-user"
      testID={testID}
    />,
  ];
}

/** What an account runs for, in the place of C-RunningChip, which belongs to the profile's screens. */
function runsFor(testID: string): ReactElement {
  return (
    <Button
      variant="secondary"
      size="sm"
      label="Running for County Treasurer"
      onPress={() => undefined}
      testID={testID}
    />
  );
}

export const STATES = {
  ownProfile: {
    ...OWN,
    actions: own('gallery.profile-header-own-profile'),
    testID: 'gallery.profile-header-own-profile',
  },
  ownProfileWithPhoto: {
    ...OWN,
    image: AVATAR_PHOTO_FIXTURE,
    actions: own('gallery.profile-header-own-profile-with-photo'),
    testID: 'gallery.profile-header-own-profile-with-photo',
  },
  // Nobody has set a name: the handle stands as the heading, and gives the initial.
  ownProfileNoName: {
    ...OWN,
    name: null,
    actions: own('gallery.profile-header-own-profile-no-name'),
    testID: 'gallery.profile-header-own-profile-no-name',
  },
  ownProfileAvatarPending: {
    ...OWN,
    notes: [
      {
        label: 'Photo in review',
        said: "Your new photo is in review. Others can't see it yet.",
      },
    ],
    actions: own('gallery.profile-header-own-profile-avatar-pending'),
    testID: 'gallery.profile-header-own-profile-avatar-pending',
  },
  ownProfileBioHeld: {
    ...OWN,
    notes: [{ label: 'Bio in review', said: "Your bio is in review. Others can't see it yet." }],
    actions: own('gallery.profile-header-own-profile-bio-held'),
    testID: 'gallery.profile-header-own-profile-bio-held',
  },
  ownProfileLongText: {
    ...OWN,
    name: 'Fixture Josephine Marguerite Marsh-Abernathy Okoro',
    bio: 'Alder since 2019. Night shift at the county hospital, day questions at the council. I answer every message, hold office hours on Saturdays and post how I voted.',
    link: {
      href: 'https://jo-marsh-for-fixture-alder-city-council-ward-three.example/',
      domain: 'jo-marsh-for-fixture-alder-city-council-ward-three.example',
    },
    actions: own('gallery.profile-header-own-profile-long-text'),
    testID: 'gallery.profile-header-own-profile-long-text',
  },
  // Another person's account, as someone who does not follow it sees it.
  user: {
    ...USER,
    actions: follow(false, 'gallery.profile-header-user-follow'),
    testID: 'gallery.profile-header-user',
  },
  userFollowing: {
    ...USER,
    actions: follow(true, 'gallery.profile-header-user-following-follow'),
    testID: 'gallery.profile-header-user-following',
  },
  // Nobody has set a name: the handle stands as the heading.
  userNoName: {
    ...USER,
    name: null,
    actions: follow(false, 'gallery.profile-header-user-no-name-follow'),
    testID: 'gallery.profile-header-user-no-name',
  },
  // With no session the counts are read and lead nowhere, and there is nothing to press.
  userLoggedOut: {
    ...USER,
    stats: [
      { id: 'posts', count: '4', word: 'posts', text: '4 posts' },
      { id: 'followers', count: '31', word: 'followers', text: '31 followers' },
      { id: 'following', count: '58', word: 'following', text: '58 following' },
    ],
    testID: 'gallery.profile-header-user-logged-out',
  },
  // The sentence stands in for everything under the name, and the one way back stays.
  userBlocked: {
    ...USER,
    notice: 'You blocked this account.',
    actions: [
      <Button
        key="unblock"
        variant="secondary"
        label="Unblock"
        onPress={() => undefined}
        testID="gallery.profile-header-user-blocked-unblock"
      />,
    ],
    testID: 'gallery.profile-header-user-blocked',
  },
  // A bio as long as one may be: 160 characters.
  userLongBio: {
    ...USER,
    bio: 'Riverbend. Water board meetings, every one. I post each agenda the night before and what they decided the morning after. Notes at https://example.test/riverbend',
    actions: follow(false, 'gallery.profile-header-user-long-bio-follow'),
    testID: 'gallery.profile-header-user-long-bio',
  },
  userWithPhoto: {
    ...USER,
    image: FIXTURE_PHOTO_1X1,
    actions: follow(false, 'gallery.profile-header-user-with-photo-follow'),
    testID: 'gallery.profile-header-user-with-photo',
  },
  // Everything an account can have: a run, an offer of help to take, and the menu.
  userFull: {
    ...USER,
    actions: [
      ...follow(true, 'gallery.profile-header-user-full-follow'),
      <Button
        key="message"
        variant="secondary"
        label="Message"
        onPress={() => undefined}
        testID="gallery.profile-header-user-full-message"
      />,
    ],
    support: (
      <Button
        variant="secondary"
        icon="volunteer"
        label="I'll help"
        onPress={() => undefined}
        testID="gallery.profile-header-user-full-help"
      />
    ),
    more: (
      <IconButton
        icon="more"
        label="More"
        onPress={() => undefined}
        testID="gallery.profile-header-user-full-more"
      />
    ),
    chip: runsFor('gallery.profile-header-user-full-running'),
    testID: 'gallery.profile-header-user-full',
  },
  // The owner's candidacy as a tag beside the name.
  ownProfileTagged: {
    ...OWN,
    tag: <Tag label="Qualified" variant="solid" />,
    actions: own('gallery.profile-header-own-profile-tagged'),
    testID: 'gallery.profile-header-own-profile-tagged',
  },
} as const satisfies Readonly<Record<string, ProfileHeaderProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
