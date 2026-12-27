import { assertNever, typeRoles } from '@citizenrun/shared';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { DimensionValue, ViewStyle } from 'react-native';
import Animated from 'react-native-reanimated';

import { elevationStyle } from '@/ui/elevation';
import { usePulse, useScreenFocused } from '@/ui/motion';
import { useTheme } from '@/ui/theme';
import { radius, size, space } from '@/ui/tokens';

export type SkeletonProps = {
  /** A 'row' has a round mark at its start; a 'plainRow' stands for a row that has none. */
  shape: 'block' | 'circle' | 'line' | 'card' | 'row' | 'plainRow' | 'canvas' | 'cell';
  /** Of a 'block' or a 'cell'. Default 'full': as wide as its parent. */
  width?: number | 'full';
  /** Of a 'block'. Default size.listRowMin. */
  height?: number;
  /** Of a 'line'. Default 1. */
  lines?: number;
  /** Of a 'cell': square corners, for a tile that touches the window's edge. */
  flush?: boolean;
  /** Look only. 'hero': on a gradient surface, in both themes. Default 'page'. */
  tone?: 'page' | 'hero';
};

/** A text bar is this share of the line of text it stands for. */
const LINE_SHARE = 0.6;
const LINE_HEIGHT = typeRoles.body.lineHeight * LINE_SHARE;
/** The height of one text bar: what a `block` takes to stand for a few words of `body` text. */
export const SKELETON_TEXT_BAR = LINE_HEIGHT;
/** The last bar of a paragraph stops short, as a last line does. */
const LAST_LINE = '60%';
/** The two short bars beside a card's avatar: a name and a line under it. */
const CARD_HEADER_LINES = ['40%', '25%'] as const;

const FULL = '100%';
const LINES: ViewStyle = { gap: space.x2 };
const HEADER: ViewStyle = { flexDirection: 'row', alignItems: 'center', gap: space.x3 };
const HEADER_LINES: ViewStyle = { flex: 1, gap: space.x2 };
// The feed card it stands for: a raised surface with the card's corners and its padding.
const CARD: ViewStyle = {
  gap: space.x2,
  paddingVertical: space.x2,
  paddingBottom: space.cardPadding,
  borderRadius: radius.card,
};
// The media stands inside the card's edges, as a post's does.
const CARD_MEDIA: ViewStyle = { marginHorizontal: space.x2 };
const CARD_SIDES: ViewStyle = { paddingHorizontal: space.cardPadding };
const ROW: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  gap: space.x3,
  minHeight: size.listRowMin,
  paddingVertical: space.x2,
};
const CIRCLE: ViewStyle = {
  width: size.avatar.sm,
  height: size.avatar.sm,
  borderRadius: radius.full,
};
const CANVAS: ViewStyle = { width: FULL, aspectRatio: 4 / 5, borderRadius: radius.row };

function bar(width: DimensionValue): ViewStyle {
  return { width, height: LINE_HEIGHT, borderRadius: radius.small };
}

/** The widths of a paragraph's bars: every one full but the last. */
function paragraph(count: number): DimensionValue[] {
  const whole = Math.max(1, Math.floor(count));
  return Array.from({ length: whole }, (_, index) => (index === whole - 1 ? LAST_LINE : FULL));
}

/** How wide the skeleton stands in its parent: at a given width, at its own, or across it. */
function frameOf(shape: SkeletonProps['shape'], width: SkeletonProps['width']): ViewStyle {
  if (shape === 'circle') {
    return { alignSelf: 'flex-start' };
  }
  if ((shape === 'block' || shape === 'cell') && typeof width === 'number') {
    return { alignSelf: 'flex-start', width };
  }
  return { alignSelf: 'stretch' };
}

/**
 * C-Skeleton: loading in the shape of what is coming, as soft rounded blocks. The whole skeleton is one
 * group on the loading pulse (MO-loading), the same beat for every skeleton on screen, and one
 * busy progress bar to a screen reader, which skips the blocks.
 */
export function Skeleton({
  shape,
  width,
  height = size.listRowMin,
  lines = 1,
  flush = false,
  tone = 'page',
}: SkeletonProps): JSX.Element {
  const theme = useTheme();
  const { t } = useTranslation('common');
  // MO-loading: the pulse stops while another screen covers this one.
  const pulse = usePulse(useScreenFocused());
  const ground = {
    backgroundColor: tone === 'hero' ? theme.color.heroGlass : theme.color.skeleton,
  };

  const block = (style: ViewStyle, key?: number): JSX.Element => (
    <View key={key} style={[style, ground]} />
  );
  const bars = (widths: readonly DimensionValue[]): JSX.Element[] =>
    widths.map((barWidth, index) => block(bar(barWidth), index));

  const drawn = (): JSX.Element => {
    switch (shape) {
      case 'block':
        return block({ width: FULL, height, borderRadius: radius.small });
      case 'circle':
        return block(CIRCLE);
      case 'line':
        return <View style={LINES}>{bars(paragraph(lines))}</View>;
      case 'canvas':
        return block(CANVAS);
      case 'cell':
        return block(flush ? { ...CANVAS, borderRadius: radius.none } : CANVAS);
      case 'card':
        return (
          <View
            style={[
              CARD,
              elevationStyle(theme.name, 'card'),
              { backgroundColor: theme.color.surface },
            ]}
          >
            <View style={[HEADER, CARD_SIDES]}>
              {block(CIRCLE)}
              <View style={HEADER_LINES}>{bars(CARD_HEADER_LINES)}</View>
            </View>
            <View style={CARD_MEDIA}>{block(CANVAS)}</View>
            <View style={[LINES, CARD_SIDES]}>{bars(paragraph(2))}</View>
          </View>
        );
      case 'row':
        return (
          <View style={ROW}>
            {block(CIRCLE)}
            <View style={HEADER_LINES}>{bars(paragraph(2))}</View>
          </View>
        );
      case 'plainRow':
        return (
          <View style={ROW}>
            <View style={HEADER_LINES}>{bars(paragraph(2))}</View>
          </View>
        );
      default:
        return assertNever(shape);
    }
  };

  return (
    // `accessible` makes the skeleton one element for the phone's screen reader.
    <Animated.View
      style={[frameOf(shape, width), pulse]}
      accessible={true}
      role="progressbar"
      aria-label={t('ui.loading')}
      aria-busy={true}
    >
      <View
        aria-hidden={true}
        accessibilityElementsHidden={true}
        importantForAccessibility="no-hide-descendants"
      >
        {drawn()}
      </View>
    </Animated.View>
  );
}
