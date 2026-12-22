import { MONOGRAM, WORDMARK, WordmarkSvg } from '@citizenrun/cards/shell';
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
/** How much of the tile's width its two letters take. */
const LETTERS_SHARE = 0.62;
const LETTERS_CAP = (size.chipSmall * LETTERS_SHARE * MONOGRAM.height) / MONOGRAM.width;
const LETTERS: ViewStyle = { width: size.chipSmall * LETTERS_SHARE, height: LETTERS_CAP };

/**
 * The lockup: the two letters in white on a tile of the avatar gradient, then the typeset name,
 * in the phone's app bar and at the top of the rail. On a gradient surface the name stands alone
 * in the color of text there. Screen readers hear the name once, as an image.
 */
export function Lockup({ form, capHeight }: LockupProps): JSX.Element {
  const theme = useTheme();
  const onGradient = useOnGradientSurface();
  const name =
    form === 'tile' ? null : (
      <View style={{ width: (capHeight * WORDMARK.width) / WORDMARK.height, height: capHeight }}>
        <WordmarkSvg
          variant="wordmark"
          capHeight={capHeight}
          fill={onGradient ? theme.color.onHero : theme.color.text}
        />
      </View>
    );
  return (
    <View style={ROW} accessible={true} role="img" accessibilityLabel={BRAND.displayName}>
      {onGradient && form === 'full' ? null : (
        <View style={TILE}>
          <GradientFill gradient="avatar" />
          {/* In a view of their own, so the letters are painted over the fill and not under it. */}
          <View style={LETTERS}>
            <WordmarkSvg variant="monogram" capHeight={LETTERS_CAP} fill={theme.color.onHero} />
          </View>
        </View>
      )}
      {name}
    </View>
  );
}
