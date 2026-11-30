import type { JSX, ReactElement, ReactNode } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { elevationStyle } from '@/ui/elevation';
import { useTheme } from '@/ui/theme';
import { radius, space } from '@/ui/tokens';

import { Icon } from './icon';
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
 * C-SharedItemCard: the row card. A raised surface card holding the item's tile or picture, its
 * title over up to two caption lines, and a chevron when it opens something. It is native text, so
 * it grows with the text size and nothing is cut; it stands where a canvas would be too narrow,
 * and never holds one. An item that is gone is one sentence on the well.
 */
export function SharedItemCard({
  leading,
  title,
  lines,
  href,
  unavailableText = null,
  testID,
}: SharedItemCardProps): JSX.Element {
  const theme = useTheme();
  const shown = lines.slice(0, 2);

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
        <Text role="caption" tone="secondary">
          {text}
        </Text>
      </>
    );

  const card = (ground: string, link: boolean): ReactNode => (
    <View style={[CARD, elevationStyle(theme.name, 'raised'), { backgroundColor: ground }]}>
      {leading}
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
  return (
    <Pressable
      role="link"
      href={href}
      label={[title, ...shown].join('. ')}
      // The card paints its own fills, under its shadow, and its content gives when pressed.
      hover="none"
      feedback="move"
      radius={radius.row}
      testID={testID}
    >
      {({ hovered, pressed }) =>
        card(
          pressed ? theme.color.pressedBg : hovered ? theme.color.hoverBg : theme.color.surface,
          true,
        )
      }
    </Pressable>
  );
}
