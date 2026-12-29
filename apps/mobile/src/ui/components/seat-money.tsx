import { useState } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { elevationStyle } from '@/ui/elevation';
import { useTheme } from '@/ui/theme';
import { radius, size, space } from '@/ui/tokens';

import { Icon } from './icon';
import { MoneyFacts } from './money-facts';
import type { MoneyFactsProps } from './money-facts';
import { Pressable } from './pressable';
import { Text } from './text';
import { WordSpace } from './word-space';

export type SeatMoneyProps = MoneyFactsProps & {
  /** What the last winner and the runner-up spent, in one line. */
  line: string;
  /** The day of that race; null where the line is of no one race. */
  day: string | null;
  testID: string;
};

const CARD: ViewStyle = { borderRadius: radius.card };
const ROW: ViewStyle = {
  minHeight: size.target,
  flexDirection: 'row',
  alignItems: 'center',
  gap: space.x3,
  paddingHorizontal: space.cardPadding,
  paddingVertical: space.x4,
};
const WORDS: ViewStyle = { flex: 1, minWidth: 0, gap: space.pip };
const DETAIL: ViewStyle = { paddingHorizontal: space.cardPadding, paddingBottom: space.x4 };

/**
 * C-SeatMoney: what the last race for a seat cost, in one line with its day. One press opens the last
 * races: the winner's and the runner-up's spending, what it was for each vote, and the margin.
 */
export function SeatMoney({
  line,
  day,
  groups,
  lines,
  sources,
  testID,
}: SeatMoneyProps): JSX.Element {
  const theme = useTheme();
  const [open, setOpen] = useState(false);
  return (
    <View
      style={[CARD, elevationStyle(theme.name, 'card'), { backgroundColor: theme.color.surface }]}
      testID={testID}
    >
      <Pressable
        role="button"
        label={day === null ? line : `${line}. ${day}`}
        state={{ expanded: open }}
        onPress={() => {
          setOpen(!open);
        }}
        hover="fill"
        ringInside={true}
        radius={radius.card}
        testID={`${testID}-more`}
      >
        <View style={ROW}>
          <View style={WORDS}>
            <Text role="label">{line}</Text>
            {/* Opened, the race under the line begins with its day. */}
            {day === null || open ? null : (
              <>
                <WordSpace />
                <Text role="caption" tone="secondary">
                  {day}
                </Text>
              </>
            )}
          </View>
          <Icon name={open ? 'minus' : 'chevronDown'} size="medium" tone="secondary" />
        </View>
      </Pressable>
      {open ? (
        <View style={DETAIL} testID={`${testID}-detail`}>
          <MoneyFacts groups={groups} lines={lines} sources={sources} />
        </View>
      ) : null}
    </View>
  );
}
