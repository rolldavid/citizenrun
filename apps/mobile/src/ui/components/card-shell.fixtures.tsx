import { repostHeaderLine } from '@citizenrun/cards';
import { Suspense, type JSX } from 'react';

import type { ColorToken } from '@/ui/tokens';

import { FIXTURE_REPOSTS } from './__fixtures__/feed-items';
import { FIXTURE_ALT_TEXT, FixtureRunAgainstCanvas, fixtureT } from './__fixtures__/fixture-canvas';
import { FIXTURE_PAGER_LABEL, FixturePager } from './__fixtures__/fixture-pager';
import { FIXTURE_PHOTO_4X5 } from './__fixtures__/media';
import { ActionRow } from './action-row';
import { STATES as ACTION_ROW_STATES } from './action-row.fixtures';
import { Avatar } from './avatar';
import type { CardShellProps } from './card-shell';
import { MediaImage, MediaTapLayer } from './media-tap-layer';
import { OfficeTile } from './office-tile';
import type { InteractionPreviewState } from './pressable';
import { Text } from './text';

const OFFICE_PAGE = '/office/fixture-county-treasurer';

/** The action row under the box, before Run exists; each state names its own, so no id repeats on a page. */
function actions(testID: string): JSX.Element {
  return <ActionRow {...ACTION_ROW_STATES.rowRunIdle} testID={testID} />;
}

const HEADER = {
  leading: <OfficeTile illustration="county-treasurer" size="md" />,
  title: 'In your county',
  subtitle: (
    <Text role="caption" tone="secondary" numberOfLines={1}>
      Matches Property taxes
    </Text>
  ),
  onOpenMenu: null,
} as const;

const BOX = {
  kind: 'canvas',
  canvas: <FixtureRunAgainstCanvas variant="known" />,
  altText: FIXTURE_ALT_TEXT.known,
} as const;

const META = (
  <>
    <Text role="label">Filing closes Fri, Nov 27. Confirm with your election office.</Text>
    <Text role="caption">$50 to file.</Text>
  </>
);

const POST_PAGE = '/p/fixture-1';

// Dana Okafor is one of the invented people of the reference mockups.
const POST_HEADER = {
  leading: <Avatar size="sm" image={null} name="Dana Okafor" handle="dana.okafor" decorative />,
  title: 'Dana Okafor',
  subtitle: (
    <Text role="caption" tone="secondary" numberOfLines={1}>
      <Text role="meta">@dana.okafor</Text> · Running for City Council, Ward 3
    </Text>
  ),
  onOpenMenu: null,
} as const;

const POST_META = (
  <Text role="caption" tone="secondary">
    2 h
  </Text>
);

/** One 4:5 photo for a media box, under the id its state gives it. */
function photo(testID: string): JSX.Element {
  return (
    <MediaTapLayer label="Photo by Dana Okafor" testID={testID}>
      <Suspense fallback={null}>
        <MediaImage
          source={FIXTURE_PHOTO_4X5.url}
          recyclingKey={testID}
          accessible={false}
          style={{ width: '100%', height: '100%' }}
        />
      </Suspense>
    </MediaTapLayer>
  );
}

export const STATES = {
  // A generated card: the reason it is shown, the 4:5 box as a link, the action row, two meta lines.
  canvas: {
    header: HEADER,
    box: BOX,
    href: OFFICE_PAGE,
    actions: actions('gallery.card-shell-canvas-actions'),
    meta: META,
    testID: 'gallery.card-shell-canvas',
  },
  withMenu: {
    header: { ...HEADER, onOpenMenu: () => undefined },
    box: BOX,
    href: OFFICE_PAGE,
    actions: actions('gallery.card-shell-with-menu-actions'),
    meta: META,
    testID: 'gallery.card-shell-with-menu',
  },
  // Nothing to open: the box is a picture with its alt text.
  noHref: {
    header: HEADER,
    box: BOX,
    actions: actions('gallery.card-shell-no-href-actions'),
    meta: META,
    testID: 'gallery.card-shell-no-href',
  },
  titleLink: {
    header: { ...HEADER, titleHref: OFFICE_PAGE },
    box: BOX,
    href: OFFICE_PAGE,
    actions: actions('gallery.card-shell-title-link-actions'),
    meta: META,
    testID: 'gallery.card-shell-title-link',
  },
  // A reason longer than its line is cut on one line.
  longReason: {
    header: {
      ...HEADER,
      title: 'In your county and in the districts you follow around Fixture Alder',
    },
    box: BOX,
    href: OFFICE_PAGE,
    actions: actions('gallery.card-shell-long-reason-actions'),
    meta: META,
    testID: 'gallery.card-shell-long-reason',
  },
  noActions: {
    header: HEADER,
    box: BOX,
    href: OFFICE_PAGE,
    actions: null,
    meta: META,
    testID: 'gallery.card-shell-no-actions',
  },
  loading: {
    header: HEADER,
    box: BOX,
    href: OFFICE_PAGE,
    actions: actions('gallery.card-shell-loading-actions'),
    meta: META,
    loading: true,
    testID: 'gallery.card-shell-loading',
  },
  // A post's box: media in place of a canvas. The media draw the one press target of the box,
  // which opens the card's address on one press and likes on two.
  mediaBox: {
    header: POST_HEADER,
    box: { kind: 'media', media: photo('gallery.card-shell-media-box-photos') },
    href: POST_PAGE,
    onDoubleTap: () => undefined,
    actions: null,
    meta: POST_META,
    testID: 'gallery.card-shell-media-box',
  },
  // Nowhere to go: a double tap still likes.
  mediaBoxNoLink: {
    header: POST_HEADER,
    box: { kind: 'media', media: photo('gallery.card-shell-media-box-no-link-photos') },
    onDoubleTap: () => undefined,
    actions: null,
    meta: POST_META,
    testID: 'gallery.card-shell-media-box-no-link',
  },
  // A repost: its one line above the header, and the original under it, unchanged.
  withRepost: {
    repost: { text: repostHeaderLine({ reposts: FIXTURE_REPOSTS, repostCount: 3 }, fixtureT()) },
    header: POST_HEADER,
    box: { kind: 'media', media: photo('gallery.card-shell-with-repost-photos') },
    href: POST_PAGE,
    actions: null,
    meta: POST_META,
    testID: 'gallery.card-shell-with-repost',
  },
  // The box tells the screen it was opened before it goes to its page.
  withOnOpen: {
    header: HEADER,
    box: BOX,
    href: OFFICE_PAGE,
    onOpen: () => undefined,
    actions: actions('gallery.card-shell-with-on-open-actions'),
    meta: META,
    testID: 'gallery.card-shell-with-on-open',
  },
  // A header that goes to its author: the avatar and the two lines are one link, beside the menu.
  withTitleHref: {
    header: { ...POST_HEADER, titleHref: '/u/dana.okafor', onOpenMenu: () => undefined },
    box: { kind: 'media', media: photo('gallery.card-shell-with-title-href-photos') },
    href: POST_PAGE,
    onOpen: () => undefined,
    actions: null,
    meta: POST_META,
    testID: 'gallery.card-shell-with-title-href',
  },
  // A carousel's box: a group named by the position, whose pages own their presses.
  pagerBox: {
    header: HEADER,
    box: {
      kind: 'pager',
      pager: <FixturePager href={OFFICE_PAGE} testID="gallery.card-shell-pager-box-pager" />,
      label: FIXTURE_PAGER_LABEL,
    },
    actions: actions('gallery.card-shell-pager-box-actions'),
    meta: META,
    testID: 'gallery.card-shell-pager-box',
  },
} as const satisfies Readonly<Record<string, CardShellProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
