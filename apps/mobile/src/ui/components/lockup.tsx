import { MARK_BESIDE_NAME, MarkSvg, WORDMARK, WordmarkSvg } from '@citizenrun/cards/shell';
import { BRAND } from '@citizenrun/shared';
import { useId } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { useTheme } from '@/ui/theme';
import { size, space } from '@/ui/tokens';

import { useOnGradientSurface } from './pressable';

export type LockupProps = {
  /** 'full': the mark, then the name. 'mark': the mark alone, at the top of the icon rail. */
  form: 'full' | 'mark';
  /** The height of the name's capitals: one of size.wordmarkCap. It also sizes the mark. */
  capHeight: number;
};

const ROW: ViewStyle = { flexDirection: 'row', alignItems: 'center', gap: space.x2 };
/** On the page the row is as high as a small chip in every form, so what stands under it keeps its place. */
const ROW_ON_PAGE: ViewStyle = { ...ROW, minHeight: size.chipSmall };

/** How large the lockup is drawn on the page, for a link around it. */
export function lockupSize({ form, capHeight }: LockupProps): { width: number; height: number } {
  const side = Math.round(capHeight * MARK_BESIDE_NAME.side);
  const name = form === 'mark' ? 0 : space.x2 + (capHeight * WORDMARK.width) / WORDMARK.height;
  return { width: side + name, height: Math.max(side, size.chipSmall) };
}

/**
 * The lockup: the mark in its gradient, then the typeset name in the color of text, in the phone's
 * app bar and at the top of the rail. The mark has no ground of its own. On a gradient surface both
 * stand in white. Screen readers hear the name once, as an image.
 */
export function Lockup({ form, capHeight }: LockupProps): JSX.Element {
  const theme = useTheme();
  const onGradient = useOnGradientSurface();
  const id = `mark-${useId().replace(/[^A-Za-z0-9]/g, '')}`;
  const { angle, stops } = theme.gradient.mark;
  const side = Math.round(capHeight * MARK_BESIDE_NAME.side);
  return (
    <View
      style={onGradient ? ROW : ROW_ON_PAGE}
      accessible={true}
      role="img"
      accessibilityLabel={BRAND.displayName}
    >
      <View style={{ width: side, height: side }}>
        <MarkSvg size={side} fill={onGradient ? theme.color.onHero : { id, angle, stops }} />
      </View>
      {form === 'mark' ? null : (
        <View style={{ width: (capHeight * WORDMARK.width) / WORDMARK.height, height: capHeight }}>
          <WordmarkSvg
            capHeight={capHeight}
            fill={onGradient ? theme.color.onHero : theme.color.text}
          />
        </View>
      )}
    </View>
  );
}
