import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { Text } from '@/ui/components/text';
import { elevationStyle } from '@/ui/elevation';
import { useTheme } from '@/ui/theme';
import { radius, space } from '@/ui/tokens';

import type { StateLine } from './present-office-states';

const CARD: ViewStyle = { borderRadius: radius.card, overflow: 'hidden' };
const LINE: ViewStyle = { paddingVertical: space.x2, paddingHorizontal: space.x4 };
// Both on one line, the votes at its end; the votes go under a name that leaves them no room.
const HEAD: ViewStyle = {
  flexDirection: 'row',
  flexWrap: 'wrap',
  alignItems: 'baseline',
  columnGap: space.x3,
};
const PLACE: ViewStyle = { flexGrow: 1 };

/**
 * How each state votes, two lines a state: its name with its electoral votes, and under them the winner
 * over the full width; before the vote the first line alone. It is C-Table's card and grounds for a page
 * too narrow for columns, and for larger text. Nothing in it is a stop for the keyboard.
 */
export function OfficeStateLines({
  caption,
  lines,
  testID,
}: {
  caption: string;
  lines: readonly StateLine[];
  testID: string;
}): JSX.Element {
  const theme = useTheme();
  return (
    <View
      role="list"
      aria-label={caption}
      style={[CARD, elevationStyle(theme.name, 'card'), { backgroundColor: theme.color.surface }]}
      testID={testID}
    >
      {lines.map((line, at) => (
        <View
          key={line.id}
          // The first is on the card's own ground, so that the card has an edge at its top.
          role="listitem"
          style={[LINE, at % 2 === 1 ? { backgroundColor: theme.color.bg } : null]}
          testID={`${testID}-${line.id}`}
        >
          <View style={HEAD}>
            <View style={PLACE}>
              <Text role="label">{line.place}</Text>
            </View>
            <Text role="meta" tone="secondary">
              {line.votes}
            </Text>
          </View>
          {line.winner === null ? null : <Text role="body">{line.winner}</Text>}
        </View>
      ))}
    </View>
  );
}
