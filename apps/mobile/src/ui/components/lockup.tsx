import { MarkSvg, WORDMARK, WordmarkSvg, markSizeOnTile } from '@citizenrun/cards/shell';
import { BRAND } from '@citizenrun/shared';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { useTheme } from '@/ui/theme';
import { radius, size, space } from '@/ui/tokens';

import { GradientFill } from './gradient-fill';
import { useOnGradientSurface } from './pressable';

export type LockupProps = {
  /** 'full': the tile, then the name. 'tile': the tile alone, at the top of the icon rail. */
  form: 'full' | 'tile';
  /** The height of the name's capitals: one of size.wordmarkCap. */
  capHeight: number;
};

const ROW: ViewStyle = { flexDirection: 'row', alignItems: 'center', gap: space.x2 };
const TILE: ViewStyle = {
  width: size.chipSmall,
  height: size.chipSmall,
  borderRadius: radius.small,
  overflow: 'hidden',
  alignItems: 'center',
  justifyContent: 'center',
};
/** The side of the mark on its tile, as the tile's drawing places it. */
const MARK_ON_TILE = Math.round(markSizeOnTile(size.chipSmall) * 10) / 10;
const MARK_BOX: ViewStyle = { width: MARK_ON_TILE, height: MARK_ON_TILE };
/** The mark standing with no tile, beside the name: its side for each unit of the name's cap height. */
const MARK_BESIDE_NAME = 1.5;

/**
 * The lockup: the mark in white on a tile of the avatar gradient, then the typeset name, in the
 * phone's app bar and at the top of the rail. On a gradient surface the tile goes: the mark stands
 * in the color of text there, beside the name in the same color. Screen readers hear the name
 * once, as an image.
 */
export function Lockup({ form, capHeight }: LockupProps): JSX.Element {
  const theme = useTheme();
  const onGradient = useOnGradientSurface();
  const name =
    form === 'tile' ? null : (
      <View style={{ width: (capHeight * WORDMARK.width) / WORDMARK.height, height: capHeight }}>
        <WordmarkSvg
          capHeight={capHeight}
          fill={onGradient ? theme.color.onHero : theme.color.text}
        />
      </View>
    );
  const alone = Math.round(capHeight * MARK_BESIDE_NAME);
  return (
    <View style={ROW} accessible={true} role="img" accessibilityLabel={BRAND.displayName}>
      {onGradient && form === 'full' ? (
        <View style={{ width: alone, height: alone }}>
          <MarkSvg size={alone} fill={theme.color.onHero} />
        </View>
      ) : (
        <View style={TILE}>
          <GradientFill gradient="avatar" />
          {/* In a view of its own, so the mark is painted over the fill and not under it. */}
          <View style={MARK_BOX}>
            <MarkSvg size={MARK_ON_TILE} fill={theme.color.onHero} />
          </View>
        </View>
      )}
      {name}
    </View>
  );
}
