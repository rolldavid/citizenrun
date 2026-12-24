import { createContext, Suspense, useContext, useState } from 'react';
import type { Context, JSX, ReactElement, ReactNode } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';
import Animated from 'react-native-reanimated';

import { averageColor } from '@/ui/blurhash-color';
import { elevationStyle } from '@/ui/elevation';
import { motion, usePressMotion, useReducedMotion } from '@/ui/motion';
import { useTheme } from '@/ui/theme';
import { radius, size, space } from '@/ui/tokens';

import { avatarSide } from './avatar';
import { Icon } from './icon';
import { OverTarget, printsInitials, TouchTold, UNTOUCHED } from './list-row';
import { MediaImage } from './media-tap-layer';
import { Pressable } from './pressable';
import { Text } from './text';

export type SharedItemCardProps = {
  kind: 'office' | 'post' | 'person' | 'user';
  /** A `lg` C-OfficeTile, a `md` C-Avatar, or a 48-point square crop of a post's first photo. */
  leading: ReactElement;
  title: string;
  /** Up to two caption lines; a deadline in them is its date, never a bare day count. */
  lines: readonly string[];
  /** Null: the item is not a link (it is gone, or its author is blocked). */
  href: string | null;
  /** With `href` null: the one sentence that says the item is no longer there. */
  unavailableText?: string | null;
  testID: string;
};

// A row card fills the cell or the row it stands in.
const CARD: ViewStyle = {
  alignSelf: 'stretch',
  flexDirection: 'row',
  alignItems: 'center',
  borderRadius: radius.row,
  padding: space.x3,
};
const CARD_SLOT: ViewStyle = { alignSelf: 'stretch' };
/** The lines a post's caption may take in its card. */
const CAPTION_LINES = 2;
const WORDS: ViewStyle = { flex: 1, minWidth: 0, marginLeft: space.x3 };
const CHEVRON: ViewStyle = { marginLeft: space.x2 };
// Out of the card's layout, so a word space takes no room in it.
const WORD_SPACE: ViewStyle = { position: 'absolute' };
const UNAVAILABLE: ViewStyle = {
  alignSelf: 'stretch',
  borderRadius: radius.row,
  padding: space.x3,
};

/**
 * What a long press on a card does where its holder has something for it: C-MessageBubble opens the
 * message's menu from the card it holds. Null anywhere else, and a long press is then no gesture.
 */
export const SharedItemLongPressContext: Context<(() => void) | null> = createContext<
  (() => void) | null
>(null);

const THUMB: ViewStyle = {
  width: size.officeTile.lg,
  height: size.officeTile.lg,
  borderRadius: radius.none,
  overflow: 'hidden',
};
// Typed by what it holds: the box is the style of an image.
const THUMB_FILL = { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 } as const;

/**
 * The square crop of a post's first photo that a row card of a post leads with: as large as the
 * large office tile, with square corners, on the flat color of the photo until it has loaded.
 * Nothing is drawn over it.
 */
export function SharedItemThumb({
  image,
  alt,
}: {
  image: { key: string; url: string; blurhash: string | null };
  alt: string;
}): JSX.Element {
  const theme = useTheme();
  const reduced = useReducedMotion();
  return (
    <View style={[THUMB, { backgroundColor: averageColor(image.blurhash) ?? theme.color.well }]}>
      <Suspense fallback={null}>
        <MediaImage
          source={{ uri: image.url }}
          recyclingKey={image.key}
          contentFit="cover"
          // MO-loading: the photo fades in over its flat color, and under reduced motion too.
          transition={reduced ? motion.duration.fade : motion.duration.photoFade}
          alt={alt}
          accessibilityLabel={alt}
          style={THUMB_FILL}
        />
      </Suspense>
    </View>
  );
}

/**
 * A space between two parts of what the card says. Each part stands in a box of its own with
 * nothing between them in the page's text, where the last word of one would run into the first
 * word of the next. It draws nothing and no screen reader meets it.
 */
function WordSpace(): JSX.Element {
  return (
    <View style={WORD_SPACE}>
      <Text role="caption" hidden={true}>
        {' '}
      </Text>
    </View>
  );
}

/**
 * C-SharedItemCard: the row card of a shared office, post, person or account. A raised surface card
 * holding the item's tile, avatar or picture, its title over up to two caption lines, and a chevron
 * when it opens something. It is native text, so it grows with the text size; only a post's
 * caption, which is a person's own words of any length, is cut at two lines. It stands where a
 * canvas would be too narrow, and never holds one. An item that is gone is one sentence on the
 * well. An avatar's initials are drawn over the card's link and never in it, so the link's name
 * holds every word it shows.
 */
export function SharedItemCard({
  kind,
  leading,
  title,
  lines,
  href,
  unavailableText = null,
  testID,
}: SharedItemCardProps): JSX.Element {
  const theme = useTheme();
  const onLongPress = useContext(SharedItemLongPressContext);
  // A card that draws an avatar over its link moves as one with it when pressed.
  const [touch, tell] = useState(UNTOUCHED);
  const press = usePressMotion('control', touch.pressed);
  const shown = lines.slice(0, 2);
  // A post's line is its caption.
  const clamp = kind === 'post' ? CAPTION_LINES : undefined;

  if (href === null && unavailableText !== null) {
    return (
      <View style={[UNAVAILABLE, { backgroundColor: theme.color.well }]} testID={testID}>
        <Text role="caption" tone="secondary">
          {unavailableText}
        </Text>
      </View>
    );
  }

  const line = (text: string | undefined): ReactNode =>
    text === undefined ? null : (
      <>
        <WordSpace />
        <Text
          role="caption"
          tone="secondary"
          {...(clamp === undefined ? {} : { numberOfLines: clamp })}
        >
          {text}
        </Text>
      </>
    );

  const card = (ground: string, link: boolean, first: ReactNode = leading): ReactNode => (
    <View style={[CARD, elevationStyle(theme.name, 'raised'), { backgroundColor: ground }]}>
      {first}
      <View style={WORDS}>
        <Text role="label" numberOfLines={2}>
          {title}
        </Text>
        {/* Two slots, so a recycled cell keeps its parts (D-178). */}
        {line(shown[0])}
        {line(shown[1])}
      </View>
      {link ? (
        <View style={CHEVRON}>
          <Icon name="chevronRight" size="medium" tone="secondary" />
        </View>
      ) : null}
    </View>
  );

  if (href === null) {
    return (
      <View style={CARD_SLOT} testID={testID}>
        {card(theme.color.surface, false)}
      </View>
    );
  }
  // An avatar that prints initials stands over the link; the link keeps its room.
  const initialed = printsInitials(leading) ? leading : null;
  const side = initialed === null ? 0 : avatarSide(initialed.props.size);
  const target = (
    <Pressable
      role="link"
      href={href}
      label={[title, ...shown].join('. ')}
      // The card paints its own fills, under its shadow, and its content gives when pressed; with
      // an avatar over it, it is moved from outside, so the two move as one.
      hover="none"
      feedback={initialed === null ? 'move' : 'none'}
      radius={radius.row}
      {...(onLongPress === null ? {} : { onLongPress })}
      testID={testID}
    >
      {({ hovered, pressed }) => (
        <>
          {initialed === null ? null : (
            <TouchTold hovered={hovered} pressed={pressed} tell={tell} />
          )}
          {card(
            pressed ? theme.color.pressedBg : hovered ? theme.color.hoverBg : theme.color.surface,
            true,
            initialed === null ? leading : <View style={{ width: side, height: side }} />,
          )}
        </>
      )}
    </Pressable>
  );
  if (initialed === null) {
    return target;
  }
  return (
    <Animated.View style={[CARD_SLOT, press.style]}>
      {target}
      <OverTarget left={space.x3}>{initialed}</OverTarget>
    </Animated.View>
  );
}
