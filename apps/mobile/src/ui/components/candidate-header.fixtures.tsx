import { Fragment } from 'react';
import type { ReactElement } from 'react';
import { View } from 'react-native';

import type { ColorToken } from '@/ui/tokens';

import { AVATAR_PHOTO_FIXTURE } from './__fixtures__/avatar-photo';
import { discussStandIn } from './__fixtures__/discuss-stand-in';
import { Button } from './button';
import type { CandidateHeaderProps } from './candidate-header';
import { FollowButton } from './follow-button';
import { IconButton } from './icon-button';
import type { InteractionPreviewState } from './pressable';
import { Text } from './text';

/** An office or a race under the name; a screen draws its office as a link. */
function line(text: string, under: string, duty?: string): ReactElement {
  return (
    <View key={text}>
      <Text role="body">{text}</Text>
      {duty === undefined ? null : <Text role="body">{duty}</Text>}
      <Text role="caption" tone="secondary">
        {under}
      </Text>
    </View>
  );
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
  lines: [
    line(
      'Running for County Treasurer · Fixture Wren County, ZZ · Independent',
      'Filed · Election on Tue, Nov 2, 2027',
    ),
  ],
  meta: null,
  notes: [],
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
  lines: [
    line(
      'Running for County Treasurer · Fixture Wren County, ZZ · Independent',
      'Qualified · Election on Tue, Nov 2, 2027',
    ),
  ],
  meta: '@test_dana · 31 followers',
  bio: 'Bus rider and renter. Running so the county books are open to read.',
  link: { href: 'https://example.test/okafor', domain: 'example.test' },
} as const;

/** The buttons with the way into the discussion beside the first of them. */
function withDiscuss(actions: readonly ReactElement[], testID: string): ReactElement[] {
  return [
    ...actions.slice(0, 1),
    <Fragment key="discuss">
      {discussStandIn(testID)({ look: 'button', size: 'md', fullWidth: false })}
    </Fragment>,
    ...actions.slice(1),
  ];
}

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
  // Follow and Discuss together, then the offer of help.
  discuss: {
    ...CLAIMED,
    ...claimedButtons(false, 'gallery.candidate-header-discuss'),
    actions: withDiscuss(
      claimedButtons(false, 'gallery.candidate-header-discuss').actions,
      'gallery.candidate-header-discuss-entry',
    ),
    linkTestID: 'gallery.candidate-header-discuss-link',
    testID: 'gallery.candidate-header-discuss',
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
    lines: [
      line(
        'County Treasurer · Fixture Wren County, ZZ',
        'In office since 2019 · Next election Tue, Nov 2, 2027',
      ),
    ],
    photoCredit: 'Fixture Photographer, CC BY 4.0, cropped',
    actions: [follow(false, 'Carol Wynn', 'gallery.candidate-header-officeholder')],
    linkTestID: 'gallery.candidate-header-officeholder-link',
    testID: 'gallery.candidate-header-officeholder',
  },
  // What they do inside the body they sit in, and the race they are in for another office.
  duty: {
    ...UNCLAIMED,
    lines: [
      line('Council member · Fixture Wren County, ZZ', 'In office since 2023', 'Council president'),
      line('Running for Mayor · Fixture Wren County, ZZ', 'Filed · Election on Tue, Nov 2, 2027'),
    ],
    linkTestID: 'gallery.candidate-header-duty-link',
    testID: 'gallery.candidate-header-duty',
  },
  // No seat and no race on record, and a profile that takes nothing: the name alone.
  bare: {
    ...UNCLAIMED,
    lines: [],
    linkTestID: 'gallery.candidate-header-bare-link',
    testID: 'gallery.candidate-header-bare',
  },
  // A name of 50 characters and an office that wraps.
  longText: {
    ...CLAIMED,
    name: 'Maximiliana Featherstonehaugh-Montgomery Abernathy',
    lines: [
      line(
        'Running for County Treasurer and Clerk of the Board of Equalization, Fixture Wren County · Fixture Wren County, ZZ · Fixture Working Families',
        'Qualified · Election on Tue, Nov 2, 2027',
      ),
    ],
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
