import type { JSX, ReactNode } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { elevationStyle } from '@/ui/elevation';
import { useTheme } from '@/ui/theme';
import { radius, space } from '@/ui/tokens';

const CARD: ViewStyle = {
  borderRadius: radius.card,
  paddingHorizontal: space.cardPadding,
  paddingVertical: space.x2,
};

/**
 * The card of rows that keep room over and under themselves: a group card whose own room at the top
 * and the foot is smaller by what the first and the last row bring. Look only: it has no behaviour,
 * no name of its own and no test id.
 */
export function RowsCard({ children }: { children: ReactNode }): JSX.Element {
  const theme = useTheme();
  return (
    <View
      style={[CARD, elevationStyle(theme.name, 'card'), { backgroundColor: theme.color.surface }]}
    >
      {children}
    </View>
  );
}
