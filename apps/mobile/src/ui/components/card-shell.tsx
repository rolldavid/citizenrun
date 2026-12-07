import { useRecyclingState } from '@shopify/flash-list';
import type { JSX, ReactElement, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { elevationStyle } from '@/ui/elevation';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useTheme } from '@/ui/theme';
import { radius, size, space } from '@/ui/tokens';

import { DoubleTapHeart } from './double-tap-heart';
import { IconButton } from './icon-button';
import { Link } from './link';
import { MediaBoxContext } from './media-tap-layer';
import { Pressable } from './pressable';
import { Skeleton } from './skeleton';
import { Text } from './text';

export type CardShellProps = {
  header: {
    /** A C-Avatar of size sm for a post; a C-OfficeTile of size md for a generated card. */
    leading: ReactElement;
    /** A post: the author's name. A card: the reason it is shown. Never the office's name. */
    title: string;
    titleHref?: string;
    /** A post: the handle, then the context. A card: the issue match. */
    subtitle: ReactNode;
    onOpenMenu: (() => void) | null;
  };
  box:
    | { kind: 'canvas'; canvas: ReactElement; altText: string }
    /** A C-MediaCarousel, a C-VideoPlayer or a C-PostStateBlock. */
    | { kind: 'media'; media: ReactElement };
  /** Where a tap on the box goes. */
  href?: string;
  /** Posts: like. A media box alone takes it. */
  onDoubleTap?: () => void;
  /** A C-ActionRow. */
  actions: ReactElement | null;
  /** The rows of the meta block, in order. */
  meta: ReactNode;
  loading?: boolean;
  testID: string;
};

/** The box is 4:5: its width over its height. */
const BOX_RATIO = 4 / 5;

const HEADER: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  minHeight: size.cardHeaderMin,
  paddingVertical: space.x2,
};
const WORDS: ViewStyle = { flex: 1, minWidth: 0, marginLeft: space.x3 };
const MENU: ViewStyle = { marginLeft: space.x2 };
const META: ViewStyle = { rowGap: space.x2, paddingBottom: space.cardPadding };
const CARD: ViewStyle = { borderRadius: radius.card };
// The box's link lies over its canvas, edge to edge.
const OVER_BOX: ViewStyle = { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 };

type MediaBoxProps = {
  media: ReactElement;
  href: string | undefined;
  onDoubleTap: (() => void) | undefined;
  width: number;
  /** The card's own id: the box's press target is `<testID>-media`. */
  testID: string;
};

/**
 * The box of a post: its media on the well, untouched, and no press target of its own. The media
 * hold controls, so the one target of the box is the layer each of them draws between its pictures
 * and its controls; the box tells that layer where a press goes and what a double tap does. A
 * double tap stamps the large heart over the media, the only shape that ever crosses a photo
 * (MO-like). The box is not cut to its edges: a carousel's pager buttons stand outside it.
 */
function MediaBox({ media, href, onDoubleTap, width, testID }: MediaBoxProps): JSX.Element {
  const theme = useTheme();
  // Per-item state in a recycled cell (D-178): another post's box starts with no heart.
  const [heartKey, setHeartKey] = useRecyclingState<number | null>(null, [testID]);
  const handleDouble = (): void => {
    // The heart lies over the box and moves nothing a list lays out.
    setHeartKey((played) => (played ?? 0) + 1, true);
    onDoubleTap?.();
  };
  return (
    <View style={{ width, aspectRatio: BOX_RATIO, backgroundColor: theme.color.well }}>
      <MediaBoxContext
        value={{
          href: href ?? null,
          onDoubleTap: onDoubleTap === undefined ? null : handleDouble,
          onOpen: null,
          testID: `${testID}-media`,
        }}
      >
        {media}
      </MediaBoxContext>
      <DoubleTapHeart playKey={heartKey} />
    </View>
  );
}

/**
 * C-CardShell: the one frame of every feed item. A header row that says why the item is shown, a
 * 4:5 box, the action row, then the meta rows, read in that order. The canvas in the box is a
 * still: a screen reader hears the box's alt text in its place, and a tap on the box opens its
 * page with no press scale. The box's link lies over the canvas and holds none of it, so the
 * words a canvas draws are a picture's and never the link's own text, which its name would have
 * to repeat. The card is a raised surface with rounded corners at every width; on a phone it
 * stands the feed gap inside each screen edge. Its box is cut to its own edges, nothing is drawn
 * over it and no rule runs round it. A post's box holds media in place of a canvas, and is no
 * press target itself.
 */
export function CardShell({
  header,
  box,
  href,
  onDoubleTap,
  actions,
  meta,
  loading = false,
  testID,
}: CardShellProps): JSX.Element {
  const theme = useTheme();
  const layout = useBreakpoint();
  const { t } = useTranslation('common');
  // The card is as wide as its canvas: the feed gap inside each edge of a phone, the feed column's
  // width from medium up. Its header and its meta rows keep the card's own padding.
  const width = layout.canvasWidth;
  const sides = space.cardPadding;
  const placed: ViewStyle = {
    width,
    marginHorizontal: layout.breakpoint === 'compact' ? space.feedGap : 0,
  };

  if (loading) {
    return (
      // The skeleton draws the card it stands for.
      <View style={placed} testID={`${testID}-loading`}>
        <Skeleton shape="card" />
      </View>
    );
  }

  const title = (
    <Text role="label" numberOfLines={1}>
      {header.title}
    </Text>
  );
  const drawnBox = (): JSX.Element => {
    if (box.kind === 'media') {
      return (
        <MediaBox
          media={box.media}
          href={href}
          onDoubleTap={onDoubleTap}
          width={width}
          testID={testID}
        />
      );
    }
    const ground: ViewStyle = {
      width,
      aspectRatio: BOX_RATIO,
      backgroundColor: theme.color.surface,
      // Whatever the box holds is cut to its edges.
      overflow: 'hidden',
    };
    // The canvas reaches no screen reader: the box says its alt text.
    const canvas = (
      <View
        style={ground}
        aria-hidden={true}
        accessibilityElementsHidden={true}
        importantForAccessibility="no-hide-descendants"
      >
        {box.canvas}
      </View>
    );
    if (href === undefined) {
      return (
        // `accessible` makes the box one element for the phone's screen reader.
        <View accessible={true} role="img" aria-label={box.altText} testID={`${testID}-box`}>
          {canvas}
        </View>
      );
    }
    return (
      <View>
        {canvas}
        <View style={OVER_BOX}>
          {/* A card's box navigates without a press scale (MO-press). */}
          <Pressable
            role="link"
            href={href}
            label={box.altText}
            feedback="none"
            hover="none"
            radius={radius.none}
            testID={`${testID}-box`}
          >
            {/* The link is as large as the box it lies over. */}
            <View style={{ width, height: width / BOX_RATIO }} />
          </Pressable>
        </View>
      </View>
    );
  };

  return (
    <View
      style={[
        placed,
        CARD,
        elevationStyle(theme.name, 'card'),
        { backgroundColor: theme.color.surface },
      ]}
      role="group"
      testID={testID}
    >
      <View style={[HEADER, { paddingHorizontal: sides }]}>
        {header.leading}
        <View style={WORDS}>
          {header.titleHref === undefined ? (
            title
          ) : (
            <Link variant="bare" href={header.titleHref} testID={`${testID}-title`}>
              {title}
            </Link>
          )}
          {header.subtitle}
        </View>
        {header.onOpenMenu === null ? null : (
          <View style={MENU}>
            <IconButton
              icon="more"
              label={t('ui.more')}
              onPress={header.onOpenMenu}
              testID={`${testID}-menu`}
            />
          </View>
        )}
      </View>
      {drawnBox()}
      {actions}
      <View style={[META, { paddingHorizontal: sides }]}>{meta}</View>
    </View>
  );
}
