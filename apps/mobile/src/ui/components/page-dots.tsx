import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { useTheme } from '@/ui/theme';
import { radius, size, space } from '@/ui/tokens';

export type PageDotsProps = {
  count: number;
  /** The page in view, from 0. */
  index: number;
  /** The most dots there is room for: with more pages, those round the one in view show. */
  most?: number;
  testID: string;
};

const ROW: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  justifyContent: 'center',
  gap: space.x2 - space.pip,
  height: size.pageDot.row,
};

/**
 * C-PageDots: one dot for each page of a carousel, the current one in brand. It stands under the
 * media or beside it, never on it, and says nothing to a screen reader: the counter does.
 */
export function PageDots({ count, index, most = count, testID }: PageDotsProps): JSX.Element {
  const theme = useTheme();
  const drawn = Math.min(count, most);
  const first = Math.min(Math.max(index - Math.floor(drawn / 2), 0), count - drawn);
  return (
    <View
      style={ROW}
      pointerEvents="none"
      aria-hidden={true}
      accessibilityElementsHidden={true}
      importantForAccessibility="no-hide-descendants"
      testID={testID}
    >
      {Array.from({ length: drawn }, (_, place) => {
        const at = first + place;
        const side = at === index ? size.pageDot.current : size.pageDot.rest;
        return (
          <View
            key={at}
            style={{
              width: side,
              height: side,
              borderRadius: radius.full,
              backgroundColor: at === index ? theme.color.brand : theme.color.rule,
            }}
          />
        );
      })}
    </View>
  );
}
