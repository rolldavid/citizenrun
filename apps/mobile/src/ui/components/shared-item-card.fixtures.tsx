import type { ColorToken } from '@/ui/tokens';

import { Avatar } from './avatar';
import { OfficeTile } from './office-tile';
import type { InteractionPreviewState } from './pressable';
import { SharedItemThumb } from './shared-item-card';
import type { SharedItemCardProps } from './shared-item-card';

// Every place here is invented: place names start with "Fixture", and ZZ is no state.

/** The tile a row card of an office leads with: the title is printed beside it. */
const TILE = <OfficeTile illustration="county-treasurer" size="lg" decorative={true} />;

/** A flat square placeholder, written out here: no picture is fetched. */
const POST_PHOTO = {
  key: 'fixture-shared-post-photo',
  url: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAAEElEQVR42mNY0F0FRwzEcQCu0hpRMVdFYgAAAABJRU5ErkJggg==',
  blurhash: null,
} as const;

/** The author of a post with no photo, and an account: the name is printed beside the avatar. */
const DANA = (
  <Avatar size="md" image={null} name="Dana Okafor" handle="dana.okafor" decorative={true} />
);
const RENEE = (
  <Avatar size="md" image={null} name="Renee Castillo" handle="renee.castillo" decorative={true} />
);

export const STATES = {
  office: {
    kind: 'office',
    leading: TILE,
    title: 'County Treasurer',
    lines: ['Fixture Wren County, ZZ · pays $52,900 a year', 'closes Fri, Nov 27'],
    href: '/office/fixture-county-treasurer',
    testID: 'gallery.shared-item-card-office',
  },
  // A title over two lines and lines that wrap: nothing is cut.
  longText: {
    kind: 'office',
    leading: <OfficeTile illustration="water-district-board" size="lg" decorative={true} />,
    title: 'Fixture Pike Landing Irrigation and Water Conservation District, Seat 4',
    lines: [
      'Fixture Pike Landing Irrigation and Water Conservation District, ZZ · pays about $1,250 a meeting',
      'closes Fri, Nov 20 at 5:00 pm Pacific',
    ],
    href: '/office/fixture-irrigation-district-seat-4',
    testID: 'gallery.shared-item-card-long-text',
  },
  // A shared item that is gone: one sentence on the well.
  unavailable: {
    kind: 'office',
    leading: TILE,
    title: 'County Treasurer',
    lines: [],
    href: null,
    unavailableText: 'No longer available.',
    testID: 'gallery.shared-item-card-unavailable',
  },
  // The card without a target.
  notALink: {
    kind: 'office',
    leading: TILE,
    title: 'County Treasurer',
    lines: ['Fixture Wren County, ZZ · pays $52,900 a year', 'closes Fri, Nov 27'],
    href: null,
    testID: 'gallery.shared-item-card-not-a-link',
  },
  // A post leads with the square crop of its first photo.
  post: {
    kind: 'post',
    leading: <SharedItemThumb image={POST_PHOTO} alt="Photo from Dana Okafor" />,
    title: 'Dana Okafor',
    lines: ['Mill Road again tomorrow if anyone wants to come.'],
    href: '/p/fixture-post-mill-road',
    testID: 'gallery.shared-item-card-post',
  },
  // A post with no photo leads with its author.
  postNoPhoto: {
    kind: 'post',
    leading: DANA,
    title: 'Dana Okafor',
    lines: ['The board sits at 6:15 pm. Public comment is at 7:00 pm.'],
    href: '/p/fixture-post-board',
    testID: 'gallery.shared-item-card-post-no-photo',
  },
  user: {
    kind: 'user',
    leading: RENEE,
    title: 'Renee Castillo',
    lines: ['@renee.castillo'],
    href: '/u/renee.castillo',
    testID: 'gallery.shared-item-card-user',
  },
  // As a message holds it: the gallery draws it in a frame as wide as the list of conversations.
  insideMessage: {
    kind: 'office',
    leading: <OfficeTile illustration="city-council" size="lg" decorative={true} />,
    title: 'City Council, Ward 3',
    lines: ['Fixture City of Alder, ZZ · open seat', 'Pays $18,400 · closes Fri, Nov 20'],
    href: '/office/fixture-city-council-ward-3',
    testID: 'gallery.shared-item-card-inside-message',
  },
} as const satisfies Readonly<Record<string, SharedItemCardProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
