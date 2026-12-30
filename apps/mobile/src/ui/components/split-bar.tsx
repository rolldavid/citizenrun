import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { useTheme } from '@/ui/theme';
import { radius, rule, space } from '@/ui/tokens';
import type { ColorToken } from '@/ui/tokens';

import { Text } from './text';
import { WordSpace } from './word-space';

export type SplitBarProps = {
  /** The parts in the order they are drawn, each with its length from 0 to 1; together at most 1. */
  parts: readonly {
    id: 'small' | 'larger' | 'committees' | 'rest';
    label: string;
    /** Null where no report states an amount of the part. */
    value: string | null;
    share: number;
  }[];
  testID: string;
};

/** Each part keeps its color everywhere. None of them is the color of a side or of a warning. */
const FILL: Readonly<Record<SplitBarProps['parts'][number]['id'], ColorToken>> = {
  small: 'ringEnd',
  larger: 'brandText',
  committees: 'artEnd',
  rest: 'mapPlaceLine',
};

const BAR: ViewStyle = {
  flexDirection: 'row',
  gap: rule.focusGap,
  height: space.x3 + space.pip,
  borderRadius: radius.full,
  overflow: 'hidden',
};
// A part too small to see is still drawn as a point.
const PART: ViewStyle = { height: '100%', minWidth: space.x1, flexShrink: 1, flexBasis: 0 };
const WORDS: ViewStyle = { marginTop: space.x3, gap: space.x2 };
const LINE: ViewStyle = { flexDirection: 'row', alignItems: 'baseline', gap: space.x2 + space.pip };
const DOT: ViewStyle = {
  width: space.x2 + space.pip,
  height: space.x2 + space.pip,
  borderRadius: radius.full,
};
const LABEL: ViewStyle = { flex: 1, minWidth: 0 };

/**
 * One bar that shows what an amount is made of, with a line of words for each part in the bar's order:
 * its color, its name and its amount. The words say all the bar shows, so a screen reader meets them
 * alone.
 */
export function SplitBar({ parts, testID }: SplitBarProps): JSX.Element {
  const theme = useTheme();
  return (
    <View testID={testID}>
      <View aria-hidden={true} style={BAR}>
        {parts.map(({ id, share }) => (
          <View
            key={id}
            style={[PART, { flexGrow: share, backgroundColor: theme.color[FILL[id]] }]}
          />
        ))}
      </View>
      <View style={WORDS}>
        {parts.map(({ id, label, value }) => (
          <View key={id} style={LINE}>
            <View aria-hidden={true} style={[DOT, { backgroundColor: theme.color[FILL[id]] }]} />
            <View style={LABEL}>
              <Text role="caption">{label}</Text>
            </View>
            {value === null ? null : (
              <>
                <WordSpace />
                <Text role="label" tabular={true} selectable={true}>
                  {value}
                </Text>
              </>
            )}
          </View>
        ))}
      </View>
    </View>
  );
}
