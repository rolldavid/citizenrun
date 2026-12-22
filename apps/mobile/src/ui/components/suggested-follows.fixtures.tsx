import type { ColorToken } from '@/ui/tokens';

import {
  FIXTURE_CHROME_STRINGS,
  FIXTURE_SUGGESTED_ANN,
  FIXTURE_SUGGESTED_DANA,
  FIXTURE_SUGGESTED_LONG,
  FIXTURE_SUGGESTED_LUIS,
  FIXTURE_SUGGESTED_OFFICE,
  FIXTURE_SUGGESTED_RENEE,
  FIXTURE_SUGGESTED_TASHA,
} from './__fixtures__/feed-chrome';
import type { InteractionPreviewState } from './pressable';
import type { SuggestedFollowsProps } from './suggested-follows';

const toggle = (): void => undefined;

const TITLE = FIXTURE_CHROME_STRINGS.people;

export const STATES = {
  // In the feed: a candidate, a candidate the viewer follows, and an account.
  feedThree: {
    title: TITLE,
    items: [
      FIXTURE_SUGGESTED_DANA,
      { ...FIXTURE_SUGGESTED_LUIS, following: true },
      FIXTURE_SUGGESTED_TASHA,
    ],
    onToggleFollow: toggle,
    placement: 'feed',
    testID: 'gallery.suggested-follows-feed-three',
  },
  // The right column holds up to 5 rows.
  asideFive: {
    title: TITLE,
    items: [
      FIXTURE_SUGGESTED_DANA,
      FIXTURE_SUGGESTED_LUIS,
      FIXTURE_SUGGESTED_TASHA,
      FIXTURE_SUGGESTED_RENEE,
      FIXTURE_SUGGESTED_ANN,
    ],
    onToggleFollow: toggle,
    placement: 'aside',
    testID: 'gallery.suggested-follows-aside-five',
  },
  // What Home's right column asks for.
  asideThree: {
    title: TITLE,
    items: [FIXTURE_SUGGESTED_DANA, FIXTURE_SUGGESTED_LUIS, FIXTURE_SUGGESTED_TASHA],
    onToggleFollow: toggle,
    placement: 'aside',
    testID: 'gallery.suggested-follows-aside-three',
  },
  // Nobody has a photo: each disc draws initials.
  noPhoto: {
    title: TITLE,
    items: [
      { ...FIXTURE_SUGGESTED_DANA, image: null },
      { ...FIXTURE_SUGGESTED_LUIS, image: null },
      FIXTURE_SUGGESTED_TASHA,
    ],
    onToggleFollow: toggle,
    placement: 'feed',
    testID: 'gallery.suggested-follows-no-photo',
  },
  // An office among the rows: a square tile with its glyph, under the title for a mixed list.
  withOffice: {
    title: FIXTURE_CHROME_STRINGS.mixed,
    items: [FIXTURE_SUGGESTED_OFFICE, FIXTURE_SUGGESTED_DANA, FIXTURE_SUGGESTED_TASHA],
    onToggleFollow: toggle,
    placement: 'aside',
    testID: 'gallery.suggested-follows-with-office',
  },
  // The office followed: its button reads Following, at the width it had.
  withOfficeFollowing: {
    title: FIXTURE_CHROME_STRINGS.mixed,
    items: [
      { ...FIXTURE_SUGGESTED_OFFICE, following: true },
      FIXTURE_SUGGESTED_DANA,
      FIXTURE_SUGGESTED_TASHA,
    ],
    onToggleFollow: toggle,
    placement: 'aside',
    testID: 'gallery.suggested-follows-with-office-following',
  },
  // An office whose title and place run to 75 characters, in the narrow column: the name wraps.
  withOfficeLongName: {
    title: FIXTURE_CHROME_STRINGS.mixed,
    items: [
      {
        ...FIXTURE_SUGGESTED_OFFICE,
        id: 'fixture-soil-and-water-supervisor',
        illustration: 'soil-water-conservation-board',
        name: 'Fixture Soil and Water Conservation District Supervisor, Fixture Far County',
        href: '/office/fixture-soil-and-water-supervisor',
      },
      FIXTURE_SUGGESTED_DANA,
      FIXTURE_SUGGESTED_TASHA,
    ],
    onToggleFollow: toggle,
    placement: 'aside',
    testID: 'gallery.suggested-follows-with-office-long-name',
  },
  // An account with no name shows its handle.
  nameless: {
    title: TITLE,
    items: [FIXTURE_SUGGESTED_ANN, FIXTURE_SUGGESTED_TASHA],
    onToggleFollow: toggle,
    placement: 'feed',
    testID: 'gallery.suggested-follows-nameless',
  },
  // A person nobody can follow yet: the row is a link with no button.
  personNoFollow: {
    title: TITLE,
    items: [{ ...FIXTURE_SUGGESTED_DANA, canFollow: false }, FIXTURE_SUGGESTED_TASHA],
    onToggleFollow: toggle,
    placement: 'aside',
    testID: 'gallery.suggested-follows-person-no-follow',
  },
  // A long name and a long reason, in the narrow column: both wrap.
  longNames: {
    title: TITLE,
    items: [FIXTURE_SUGGESTED_LONG, FIXTURE_SUGGESTED_DANA],
    onToggleFollow: toggle,
    placement: 'aside',
    testID: 'gallery.suggested-follows-long-names',
  },
  allFollowing: {
    title: TITLE,
    items: [
      { ...FIXTURE_SUGGESTED_DANA, following: true },
      { ...FIXTURE_SUGGESTED_LUIS, following: true },
      { ...FIXTURE_SUGGESTED_TASHA, following: true },
    ],
    onToggleFollow: toggle,
    placement: 'feed',
    testID: 'gallery.suggested-follows-all-following',
  },
} as const satisfies Readonly<Record<string, SuggestedFollowsProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
