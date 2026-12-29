import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { Skeleton } from '@/ui/components/skeleton';
import { elevationStyle } from '@/ui/elevation';
import { useTheme } from '@/ui/theme';
import { radius, size, space } from '@/ui/tokens';

/** The rows the loading list stands in for. */
const ROWS = [0, 1, 2, 3, 4] as const;

const ROOT: ViewStyle = { paddingTop: space.x4 };
// A day's head: one short bar, in the room the first head keeps.
const HEAD: ViewStyle = {
  minHeight: size.buttonSmall + space.x2,
  justifyContent: 'center',
  paddingBottom: space.x2,
};
const BETWEEN_ROWS: ViewStyle = { gap: space.x2 };
// The card of the row it stands for, so that only its words change when the list arrives.
const CARD: ViewStyle = {
  paddingVertical: space.x2,
  paddingHorizontal: space.rowPadding,
  borderRadius: radius.row,
};

/** SCR-activity while it loads: one day's head and five rows, in skeleton blocks on the one pulse. */
export function ActivityLoading(): JSX.Element {
  const theme = useTheme();
  const card = [
    CARD,
    elevationStyle(theme.name, 'raised'),
    { backgroundColor: theme.color.surface },
  ];
  return (
    <View style={ROOT}>
      <View style={HEAD}>
        <Skeleton shape="line" lines={1} />
      </View>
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
