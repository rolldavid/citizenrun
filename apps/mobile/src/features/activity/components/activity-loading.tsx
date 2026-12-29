import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { Skeleton } from '@/ui/components/skeleton';
import { size, space } from '@/ui/tokens';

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

/** SCR-activity while it loads: one day's head and five rows, in skeleton blocks on the one pulse. */
export function ActivityLoading(): JSX.Element {
  return (
    <View style={ROOT}>
      <View style={HEAD}>
        <Skeleton shape="line" lines={1} />
      </View>
      <View style={BETWEEN_ROWS}>
        {ROWS.map((row) => (
          <Skeleton key={row} shape="row" />
        ))}
      </View>
    </View>
  );
}
