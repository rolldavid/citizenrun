import type { JSX, ReactNode } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { elevationStyle } from '@/ui/elevation';
import { useTheme } from '@/ui/theme';
import { radius, space } from '@/ui/tokens';

export type GroupCardProps = { children: ReactNode };

const CARD: ViewStyle = { borderRadius: radius.card, padding: space.cardPadding };

/**
 * The group card of a page section: one raised surface for lines that belong together, a meter
 * with its sentences or a figure with its inputs, under the section's head. Look only: it has no
 * behaviour, no name of its own and no test id, and what it holds is read in order.
 */
export function GroupCard({ children }: GroupCardProps): JSX.Element {
  const theme = useTheme();
  return (
    <View
      style={[CARD, elevationStyle(theme.name, 'card'), { backgroundColor: theme.color.surface }]}
    >
      {children}
    </View>
  );
}
