import type { ColorToken } from '@/ui/tokens';

import { AVATAR_PHOTO_FIXTURE } from './__fixtures__/avatar-photo';
import { FIXTURE_PHOTO_1X1 } from './__fixtures__/media';
import { Button } from './button';
import { FollowButton } from './follow-button';
import type { InteractionPreviewState } from './pressable';
import type { ProfileHeaderProps } from './profile-header';
import { Tag } from './tag';

/** An officeholder from public records: no handle, no bio, nothing to press. */
const PERSON = {
  image: null,
  name: 'Carol Wynn',
  handle: null,
  tag: null,
  lines: ['County Treasurer · Fixture Wren County, ZZ'],
  bio: null,
  link: null,
  photoCredit: null,
  stats: [],
  actions: [],
  notice: null,
} as const;

/** The viewer's own account: no photo yet, no counts, and the one way into editing it. */
const OWN = {
  ...PERSON,
  name: 'Jo Marsh',
  handle: 'jomarsh',
  lines: [],
  bio: 'Alder. Night shift, day questions.',
} as const;

/** The own profile's one action; it does nothing here. */
function edit(testID: string): ProfileHeaderProps['actions'] {
  return [
    <Button
      key="edit"
      variant="secondary"
      label="Edit profile"
      onPress={() => undefined}
      testID={testID}
    />,
  ];
}

/** Another person's account: the handle, a bio with a link in it, the link and the counts. */
const USER = {
  ...PERSON,
  name: 'Renee Castillo',
  handle: 'renee.castillo',
  lines: [],
  bio: 'Riverbend. Water board meetings, every one. https://example.test/riverbend',
  link: { href: 'https://example.test/', domain: 'example.test' },
  stats: [
    { id: 'posts', text: '4 posts' },
    { id: 'followers', text: '31 followers', href: '/u/renee.castillo/followers' },
    { id: 'following', text: '58 following', href: '/u/renee.castillo/following' },
  ],
} as const;

/** The account's follow button; it does nothing here. */
function follow(following: boolean, testID: string): ProfileHeaderProps['actions'] {
  return [
    <FollowButton
      key="follow"
      following={following}
      onToggle={() => undefined}
      subject="Renee Castillo"
      itemKey="fixture-user"
      testID={testID}
    />,
  ];
}

export const STATES = {
  person: { ...PERSON, testID: 'gallery.profile-header-person' },
  personWithPhoto: {
    ...PERSON,
    image: AVATAR_PHOTO_FIXTURE,
    photoCredit: 'Fixture Photographer, CC BY 4.0, cropped',
    testID: 'gallery.profile-header-person-with-photo',
  },
  // A candidate nobody has claimed: the initials, and where the page came from.
  unclaimed: {
    ...PERSON,
    name: 'Luis Marrero',
    tag: <Tag label="Filed" variant="outline" />,
    lines: [
      'Running for County Treasurer · Fixture Wren County, ZZ',
      'Created from public filings',
    ],
    testID: 'gallery.profile-header-unclaimed',
  },
  withTag: {
    ...PERSON,
    tag: <Tag label="Independent" variant="outline" />,
    testID: 'gallery.profile-header-with-tag',
  },
  longName: {
    ...PERSON,
    name: 'Fixture Maria Guadalupe Hernandez Castellanos de la Fuente',
    tag: <Tag label="Independent" variant="outline" />,
    testID: 'gallery.profile-header-long-name',
  },
  // An account: the handle, a bio, a link and one action.
  withActions: {
    ...PERSON,
    name: 'Dana Okafor',
    handle: 'dana_okafor',
    lines: ['Running for Fixture Alder City Council'],
    bio: 'Bus rider and renter. Running so the council meets when working people can come.',
    link: { href: 'https://okafor.example/', domain: 'okafor.example' },
    actions: [
      <FollowButton
        key="follow"
        following={false}
        onToggle={() => undefined}
        subject="Dana Okafor"
        itemKey="fixture-person"
        testID="gallery.profile-header-with-actions-follow"
      />,
    ],
    testID: 'gallery.profile-header-with-actions',
  },
  // The sentence stands in for the lines, the bio and the link.
  blocked: {
    ...PERSON,
    name: 'Dana Okafor',
    handle: 'dana_okafor',
    lines: ['Running for Fixture Alder City Council'],
    bio: 'Bus rider and renter. Running so the council meets when working people can come.',
    link: { href: 'https://okafor.example/', domain: 'okafor.example' },
    notice: 'You blocked this account.',
    testID: 'gallery.profile-header-blocked',
  },
  ownProfile: {
    ...OWN,
    actions: edit('gallery.profile-header-own-profile-edit'),
    testID: 'gallery.profile-header-own-profile',
  },
  ownProfileWithPhoto: {
    ...OWN,
    image: AVATAR_PHOTO_FIXTURE,
    actions: edit('gallery.profile-header-own-profile-with-photo-edit'),
    testID: 'gallery.profile-header-own-profile-with-photo',
  },
  // Nobody has set a name: the handle stands as the heading, and gives the initial.
  ownProfileNoName: {
    ...OWN,
    name: null,
    actions: edit('gallery.profile-header-own-profile-no-name-edit'),
    testID: 'gallery.profile-header-own-profile-no-name',
  },
  ownProfileAvatarPending: {
    ...OWN,
    note: 'Your new photo is being checked.',
    actions: edit('gallery.profile-header-own-profile-avatar-pending-edit'),
    testID: 'gallery.profile-header-own-profile-avatar-pending',
  },
  ownProfileBioHeld: {
    ...OWN,
    note: 'Your bio is being reviewed. Only you can see it for now.',
    actions: edit('gallery.profile-header-own-profile-bio-held-edit'),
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
    actions: edit('gallery.profile-header-own-profile-long-text-edit'),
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
      { id: 'posts', text: '4 posts' },
      { id: 'followers', text: '31 followers' },
      { id: 'following', text: '58 following' },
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
} as const satisfies Readonly<Record<string, ProfileHeaderProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
