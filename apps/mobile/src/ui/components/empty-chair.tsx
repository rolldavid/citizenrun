import { EmptyChairSvg } from '@citizenrun/cards/shell';
import type { JSX } from 'react';
import { View } from 'react-native';

import { useTheme } from '@/ui/theme';
import { size as sizeTokens } from '@/ui/tokens';

export type EmptyChairProps = {
  /** Default size.drawingEmpty: the drawing's width. */
  size?: number;
};

/**
 * C-EmptyChair: an empty chair in side view, whole, on the ground it stands on: its body in the art
 * gradient, the sunrise behind it in the art tint, and the cushion as its one spot of the accent
 * (D-539, D-906). Decorative: screen readers skip it, and it never moves.
 */
export function EmptyChair({
  size: width = sizeTokens.drawingEmpty,
}: EmptyChairProps): JSX.Element {
  const { color } = useTheme();
  return (
    <View
      style={{ width }}
      aria-hidden={true}
      accessibilityElementsHidden={true}
      importantForAccessibility="no-hide-descendants"
    >
      <EmptyChairSvg
        width={width}
        ink={color.artStart}
        body={[color.artStart, color.artEnd]}
        paper={color.bg}
        tone={color.artTint}
        spot={color.accent}
      />
    </View>
  );
}
