import type { ReactElement } from 'react';

import type { ColorToken } from '@/ui/tokens';

import { AVATAR_PHOTO_FIXTURE } from './__fixtures__/avatar-photo';
import { Button } from './button';
import type { CandidateHeaderProps } from './candidate-header';
import { FollowButton } from './follow-button';
import { IconButton } from './icon-button';
import type { InteractionPreviewState } from './pressable';
import { QuietRow } from './quiet-row';
import { Tag } from './tag';
import { Text } from './text';

/** A line under the name; a screen draws its office as a link. */
function words(text: string): ReactElement {
  return <Text role="body">{text}</Text>;
}

/** A follow button; it does nothing here. */
function follow(following: boolean, subject: string, testID: string): ReactElement {
  return (
    <FollowButton
      key="follow"
      following={following}
      onToggle={() => undefined}
      emphasis="lead"
      subject={subject}
      itemKey={testID}
      testID={`${testID}-follow`}
    />
  );
}

/** A button that is words alone, with the mark of a page outside the app where it leads to one. */
function quiet(label: string, testID: string, outside = false): ReactElement {
  return (
    <Button
      key={testID}
      variant="quiet"
      label={label}
      {...(outside ? { trailingIcon: 'external' as const } : {})}
      onPress={() => undefined}
      testID={testID}
    />
  );
}

function more(testID: string): ReactElement {
  return (
    <IconButton icon="more" label="More" onPress={() => undefined} testID={`${testID}-more`} />
  );
}

/** A candidate from a filing whom nobody has claimed: a public record of a person, no account. */
const UNCLAIMED = {
  image: null,
  name: 'Carol Wynn',
  tag: <Tag label="Filed" variant="solid" />,
  line: words('Running for County Treasurer · Fixture Wren County, ZZ · Independent'),
  meta: null,
  notes: [{ text: 'Created from public filings', testID: 'gallery.candidate-header-origin' }],
  bio: null,
  link: null,
  photoCredit: null,
  actions: [],
  quiet: [],
} as const;

/** The same page once its candidate has claimed it: the account's handle, bio and website. */
const CLAIMED = {
  ...UNCLAIMED,
  image: AVATAR_PHOTO_FIXTURE,
  name: 'Dana Okafor',
  tag: <Tag label="Qualified" variant="solid" />,
  meta: '@test_dana · 31 followers',
  notes: [],
  bio: 'Bus rider and renter. Running so the county books are open to read.',
  link: { href: 'https://example.test/okafor', domain: 'example.test' },
} as const;

/** What a visitor can do on a claimed page, before and after following and offering to help. */
function claimedButtons(
  done: boolean,
  testID: string,
  subject = 'Dana Okafor',
): Pick<CandidateHeaderProps, 'actions' | 'quiet' | 'more'> {
  return {
    actions: [
      follow(done, subject, testID),
      <Button
        key="help"
        variant="secondary"
        icon="volunteer"
        label={done ? 'You offered to help' : "I'll help"}
        onPress={() => undefined}
        testID={`${testID}-help`}
      />,
    ],
    quiet: [
      quiet('Message', `${testID}-message`),
      quiet('Donate', `${testID}-donate`, true),
      quiet('Volunteer', `${testID}-volunteer`, true),
    ],
    more: more(testID),
  };
}

export const STATES = {
  unclaimed: {
    ...UNCLAIMED,
    actions: [follow(false, 'Carol Wynn', 'gallery.candidate-header-unclaimed')],
    more: more('gallery.candidate-header-unclaimed'),
    linkTestID: 'gallery.candidate-header-unclaimed-link',
    testID: 'gallery.candidate-header-unclaimed',
  },
  claimed: {
    ...CLAIMED,
    ...claimedButtons(false, 'gallery.candidate-header-claimed'),
    linkTestID: 'gallery.candidate-header-claimed-link',
    testID: 'gallery.candidate-header-claimed',
  },
  // Following, and an offer made.
  claimedDone: {
    ...CLAIMED,
    ...claimedButtons(true, 'gallery.candidate-header-claimed-done'),
    linkTestID: 'gallery.candidate-header-claimed-done-link',
    testID: 'gallery.candidate-header-claimed-done',
  },
  // The claimed page as its owner sees it.
  owner: {
    ...CLAIMED,
    notes: [
      { text: 'Your new photo is being checked.', testID: 'gallery.candidate-header-owner-note' },
    ],
    actions: [
      <Button
        key="edit"
        variant="secondary"
        label="Edit profile"
        onPress={() => undefined}
        testID="gallery.candidate-header-owner-edit"
      />,
    ],
    quiet: [
      quiet('Edit links', 'gallery.candidate-header-owner-links'),
      quiet('Change photo', 'gallery.candidate-header-owner-photo'),
    ],
    linkTestID: 'gallery.candidate-header-owner-link',
    testID: 'gallery.candidate-header-owner',
  },
  // Whoever holds the office, with a photo from public records and its credit.
  officeholder: {
    ...UNCLAIMED,
    image: AVATAR_PHOTO_FIXTURE,
    tag: <Tag label="In office" variant="solid" />,
    line: words('County Treasurer · Fixture Wren County, ZZ · Party not known yet'),
    photoCredit: 'Fixture Photographer, CC BY 4.0, cropped',
    actions: [follow(false, 'Carol Wynn', 'gallery.candidate-header-officeholder')],
    linkTestID: 'gallery.candidate-header-officeholder-link',
    testID: 'gallery.candidate-header-officeholder',
  },
  // The same with what they do inside the body they sit in, one press from its source.
  duty: {
    ...UNCLAIMED,
    tag: <Tag label="In office" variant="solid" />,
    line: words('Council member · Fixture Wren County, ZZ · Nonpartisan'),
    duty: (
      <QuietRow
        label={null}
        text="Council president"
        form="line"
        onPress={() => undefined}
        testID="gallery.candidate-header-duty-duty"
      />
    ),
    linkTestID: 'gallery.candidate-header-duty-link',
    testID: 'gallery.candidate-header-duty',
  },
  // No seat and no race on record, and a profile that takes nothing: the name and where it is from.
  bare: {
    ...UNCLAIMED,
    tag: null,
    line: null,
    linkTestID: 'gallery.candidate-header-bare-link',
    testID: 'gallery.candidate-header-bare',
  },
  // A name of 50 characters and an office that wraps: the tag moves under the name.
  longText: {
    ...CLAIMED,
    name: 'Maximiliana Featherstonehaugh-Montgomery Abernathy',
    line: words(
      'Running for County Treasurer and Clerk of the Board of Equalization, Fixture Wren County · Fixture Wren County, ZZ · Fixture Working Families',
    ),
    ...claimedButtons(
      false,
      'gallery.candidate-header-long-text',
      'Maximiliana Featherstonehaugh-Montgomery Abernathy',
    ),
    linkTestID: 'gallery.candidate-header-long-text-link',
    testID: 'gallery.candidate-header-long-text',
  },
} as const satisfies Readonly<Record<string, CandidateHeaderProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
