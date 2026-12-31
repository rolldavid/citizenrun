import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { Skeleton } from '@/ui/components/skeleton';
import { elevationStyle } from '@/ui/elevation';
import { useTheme } from '@/ui/theme';
import { radius, space } from '@/ui/tokens';

/** The rows the loading list stands in for. */
const ROWS = [0, 1, 2, 3, 4] as const;

const ROOT: ViewStyle = { paddingTop: space.x4 };
const BETWEEN_ROWS: ViewStyle = { gap: space.x2 };
// The card of the row it stands for, so that only its words change when the list arrives.
const CARD: ViewStyle = {
  paddingVertical: space.x2,
  paddingHorizontal: space.rowPadding,
  borderRadius: radius.row,
};

/** SCR-activity while it loads: five rows, in skeleton blocks on the one pulse. */
export function ActivityLoading(): JSX.Element {
  const theme = useTheme();
  const card = [
    CARD,
    elevationStyle(theme.name, 'raised'),
    { backgroundColor: theme.color.surface },
  ];
  return (
    <View style={ROOT}>
      <View style={BETWEEN_ROWS}>
        {ROWS.map((row) => (
          <View key={row} style={card}>
            <Skeleton shape="row" />
          </View>
        ))}
      </View>
    </View>
  );
}
