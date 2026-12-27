import { CANVAS } from '@citizenrun/cards';
import { useRecyclingState } from '@shopify/flash-list';
import { Children, isValidElement } from 'react';
import type { JSX, ReactElement, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { GestureResponderEvent, ViewStyle } from 'react-native';

import { elevationStyle } from '@/ui/elevation';
import { cardMediaWidth, useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useTheme } from '@/ui/theme';
import { radius, size, space } from '@/ui/tokens';
import { HeroSourceView, useHeroSource } from '@/ui/transition';

import { avatarSide } from './avatar';
import { useLargerText } from './crowded-beside';
import { DoubleTapHeart } from './double-tap-heart';
import { IconButton } from './icon-button';
import { OverTarget, printsInitials } from './list-row';
import { MediaBoxContext } from './media-tap-layer';
import { Pressable } from './pressable';
import { RepostHeader } from './repost-header';
import type { RepostHeaderProps } from './repost-header';
import { Skeleton } from './skeleton';
import { Text } from './text';

export type CardShellProps = {
  /** The line over a repost or a shared office, above the header row. */
  repost?: RepostHeaderProps | null;
  header: {
    /** A C-Avatar of size sm for a post; a C-OfficeTile of size md for a generated card. */
    leading: ReactElement;
    /** A post: the author's name. A card: the reason it is shown. Never the office's name. */
    title: string;
    /** Where the leading element and the two lines go, as one link named by the title and the subtitle's words. */
    titleHref?: string;
    onOpenTitle?: () => void;
    /** A post: the handle, then the context. A card: the issue match. */
    subtitle: ReactNode;
    onOpenMenu: (() => void) | null;
  };
  box:
    | { kind: 'canvas'; canvas: ReactElement; altText: string }
    /**
     * C-SpotlightCarousel only: its pager, in a group labelled with the position. The box is never
     * pressable itself: `href` and `onOpen` do not apply to it, and the pager's pages own their presses.
     */
    | { kind: 'pager'; pager: ReactElement; label: string }
    /** A C-MediaCarousel, a C-VideoPlayer or a C-PostStateBlock. */
    | {
        kind: 'media';
        media: ReactElement;
        /** The box's width over its height, where it is not the shared 4:5. */
        ratio?: number;
        /** Told the page a carousel comes to show. */
        onPage?: (index: number) => void;
      };
  /** Where a tap on the box goes. */
  href?: string;
  /**
   * Called when the box or the header's link is activated, before `href` or `titleHref` is
   * followed. With no `href` the box is a button that calls it and does nothing else.
   */
  onOpen?: () => void;
  /** Posts: like. A media box alone takes it. */
  onDoubleTap?: () => void;
  /** A C-ActionRow. */
  actions: ReactElement | null;
  /** The rows of the meta block, in order. */
  meta: ReactNode;
  loading?: boolean;
  testID: string;
};

/** The lines a card's reason may take. */
const REASON_LINES = 2;

/** The box is 4:5: its width over its height. */
const BOX_RATIO = 4 / 5;

const HEADER: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  minHeight: size.cardHeaderMin,
  paddingVertical: space.x2,
};
const WORDS: ViewStyle = { flex: 1, minWidth: 0, marginLeft: space.x3 };
// A header that goes somewhere: one target as high as the smallest one, with room for its fill
// round the leading element and the lines, which stay where a plain header draws them.
const HEADER_LINK_ROOM: ViewStyle = {
  flex: 1,
  minWidth: 0,
  marginVertical: -space.x1,
  marginLeft: -space.x2,
};
const HEADER_LINK: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  minHeight: size.target,
  paddingVertical: space.x1,
  paddingHorizontal: space.x2,
};
// The line over the card's header, clear of the card's top edge.
const REPOST: ViewStyle = { paddingTop: space.x2 };
/** The words a node draws, in order: the header link's name holds every word it shows (WCAG 2.5.3). */
function wordsOf(node: ReactNode): string {
  return Children.toArray(node)
    .map((child) => {
      if (typeof child === 'string' || typeof child === 'number') {
        return String(child);
      }
      if (isValidElement<{ children?: ReactNode }>(child)) {
        return wordsOf(child.props.children);
      }
      return '';
    })
    .join('');
}

const MENU: ViewStyle = { marginLeft: space.x2 };
const META: ViewStyle = { rowGap: space.x2, paddingBottom: space.cardPadding };
// Under a picture with no row of actions between them.
const META_ALONE: ViewStyle = { paddingTop: space.x3 };
const CARD: ViewStyle = { borderRadius: radius.card };
// A post's media stands inside the card's edges, in its middle, with corners of its own.
const MEDIA: ViewStyle = { alignSelf: 'center', borderRadius: radius.row };
// The box's link lies over its canvas, edge to edge.
const OVER_BOX: ViewStyle = { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 };

type MediaBoxProps = {
  media: ReactElement;
  href: string | undefined;
  onDoubleTap: (() => void) | undefined;
  onOpen: (() => void) | undefined;
  onPage: ((index: number) => void) | undefined;
  /** The box's own width, and its width over its height. */
  width: number;
  ratio: number;
  /** The card's own id: the box's press target is `<testID>-media`. */
  testID: string;
};

/**
 * The box of a post: its media on the well, inset from the card's edges, untouched, and no press
 * target of its own. From medium up it is no larger than leaves the card's actions in the window
 * with it. The media hold controls, so the one target of the box is the layer each of them draws between its pictures
 * and its controls; the box tells that layer where a press goes and what a double tap does. A
 * double tap stamps the large heart over the media, the only shape that ever crosses a photo
 * (MO-like). The box is not cut to its edges: a carousel's pager buttons stand outside it.
 */
function MediaBox({
  media,
  href,
  onDoubleTap,
  onOpen,
  onPage,
  width,
  ratio,
  testID,
}: MediaBoxProps): JSX.Element {
  const theme = useTheme();
  // Per-item state in a recycled cell (D-178): another post's box starts with no heart.
  const [heartKey, setHeartKey] = useRecyclingState<number | null>(null, [testID]);
  const handleDouble = (): void => {
    // The heart lies over the box and moves nothing a list lays out.
    setHeartKey((played) => (played ?? 0) + 1, true);
    onDoubleTap?.();
  };
  return (
    <View style={[MEDIA, { width, aspectRatio: ratio, backgroundColor: theme.color.well }]}>
      <MediaBoxContext
        value={{
          href: href ?? null,
          onDoubleTap: onDoubleTap === undefined ? null : handleDouble,
          onOpen: onOpen ?? null,
          testID: `${testID}-media`,
          corner: radius.row,
          ratio,
          ...(onPage === undefined ? {} : { onPage }),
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
 * press target itself; neither is a carousel's, a group named by the position whose pages own
 * their presses. A repost or a shared office has its one line above the header. The box and the
 * header's link tell the screen they were opened before they go anywhere. The card is whole in its
 * first frame: nothing in it fades or rises as it arrives (MO-feed-enter). In a list that marks its
 * cards as sources, the canvas of a box that opens an office's page grows into that page's hero
 * (MO-card-to-page): the transition takes the press, and any other box navigates as it always has.
 */
export function CardShell({
  repost,
  header,
  box,
  href,
  onOpen,
  onDoubleTap,
  actions,
  meta,
  loading = false,
  testID,
}: CardShellProps): JSX.Element {
  const theme = useTheme();
  const layout = useBreakpoint();
  const { t } = useTranslation('common');
  const larger = useLargerText();
  // Called for every card, whatever its box: a recycled cell may hold a post next. Only a canvas
  // that is drawn can fly, so a media box, a pager and a card that still loads hand it nothing.
  const hero = useHeroSource({
    kind: 'cardToPage',
    href,
    content: !loading && box.kind === 'canvas' ? box.canvas : null,
  });
  // The card is as wide as its canvas: the feed gap inside each edge of a phone, the feed column's
  // width from medium up. Its header and its meta rows keep the card's own padding.
  const width = layout.canvasWidth;
  const openTitle = header.onOpenTitle ?? onOpen;
  // Round a canvas they stand on the canvas's own margin where that is the wider of the two, so the
  // drawing, the buttons and the words keep one edge.
  const inset =
    box.kind === 'media'
      ? 0
      : Math.max(0, Math.round((width * CANVAS.margin) / CANVAS.width) - space.cardPadding);
  const sides = space.cardPadding + inset;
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

  // A post's name keeps to one line. A reason has two, and is whole with larger text.
  const reasonLines = larger ? {} : { numberOfLines: REASON_LINES };
  const title = (
    <Text role="label" {...(box.kind === 'media' ? { numberOfLines: 1 } : reasonLines)}>
      {header.title}
    </Text>
  );
  // An avatar that prints initials stands over the header's link, which keeps its room: the
  // link's name then holds every word in it.
  const initialed =
    header.titleHref !== undefined && printsInitials(header.leading) ? header.leading : null;
  const initialSide = initialed === null ? 0 : avatarSide(initialed.props.size);
  const drawnBox = (): JSX.Element => {
    if (box.kind === 'media') {
      const ratio = box.ratio ?? BOX_RATIO;
      return (
        <MediaBox
          media={box.media}
          href={href}
          onDoubleTap={onDoubleTap}
          onOpen={onOpen}
          onPage={box.onPage}
          width={cardMediaWidth(layout, width, ratio)}
          ratio={ratio}
          testID={testID}
        />
      );
    }
    if (box.kind === 'pager') {
      return (
        // A group named by the position. What it holds is read as it is, and is not cut: a
        // carousel's pager buttons stand outside the box's edges.
        <View
          style={{ width, aspectRatio: BOX_RATIO, backgroundColor: theme.color.surface }}
          role="group"
          aria-label={box.label}
          testID={`${testID}-box`}
        >
          {box.pager}
        </View>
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
        <HeroSourceView binding={hero}>{box.canvas}</HeroSourceView>
      </View>
    );
    if (href === undefined && onOpen === undefined) {
      return (
        // `accessible` makes the box one element for the phone's screen reader.
        <View accessible={true} role="img" aria-label={box.altText} testID={`${testID}-box`}>
          {canvas}
        </View>
      );
    }
    // The screen is told first. A transition that takes the press opens the page itself, so the
    // link is kept from following its address as well; any other press is the link's own.
    const openBox = (event: GestureResponderEvent): void => {
      onOpen?.();
      if (hero.open(event)) event.preventDefault();
    };
    return (
      <View>
        {canvas}
        <View style={OVER_BOX}>
          {/* A card's box navigates without a press scale (MO-press). With nowhere to go it is a
              button that tells the screen and does nothing else. */}
          <Pressable
            role={href === undefined ? 'button' : 'link'}
            {...(href === undefined ? {} : { href })}
            {...(onOpen === undefined && !hero.enabled ? {} : { onPressEvent: openBox })}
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
      {repost === undefined || repost === null ? null : (
        <View style={[REPOST, { paddingHorizontal: sides }]}>
          <RepostHeader {...repost} testID={repost.testID ?? `${testID}-repost`} />
        </View>
      )}
      <View style={[HEADER, { paddingHorizontal: sides }]}>
        {header.titleHref === undefined ? (
          <>
            {header.leading}
            <View style={WORDS}>
              {title}
              {header.subtitle}
            </View>
          </>
        ) : (
          <View style={HEADER_LINK_ROOM}>
            <Pressable
              role="link"
              href={header.titleHref}
              {...(openTitle === undefined ? {} : { onPress: openTitle })}
              label={[header.title, wordsOf(header.subtitle)]
                .filter((part) => part !== '')
                .join(' ')}
              feedback="fill"
              hover="fill"
              testID={`${testID}-header`}
            >
              <View style={HEADER_LINK}>
                {initialed === null ? (
                  header.leading
                ) : (
                  <View style={{ width: initialSide, height: initialSide }} />
                )}
                <View style={WORDS}>
                  {title}
                  {header.subtitle}
                </View>
              </View>
            </Pressable>
            {initialed === null ? null : <OverTarget left={space.x2}>{initialed}</OverTarget>}
          </View>
        )}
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
      {inset === 0 || actions === null ? (
        actions
      ) : (
        <View style={{ paddingHorizontal: inset }}>{actions}</View>
      )}
      <View style={[META, actions === null ? META_ALONE : null, { paddingHorizontal: sides }]}>
        {meta}
      </View>
    </View>
  );
}
