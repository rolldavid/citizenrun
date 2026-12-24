import type { TFunction } from '@citizenrun/shared';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';
import Animated from 'react-native-reanimated';

import { Text } from '@/ui/components/text';
import { useElevation } from '@/ui/elevation';
import { motion, useRise } from '@/ui/motion';
import { useTheme } from '@/ui/theme';
import { radius, space } from '@/ui/tokens';

import type { DistrictRevealViewModel } from '../view-models/reveal.types';

import { revealRowLevel } from './present-reveal';

type Row = DistrictRevealViewModel['rows'][number];

export type RevealRowsProps = {
  rows: readonly Row[];
  /** Whether a row's district has been drawn: until then the row holds its place, unseen. */
  isShown: (row: Row) => boolean;
  columns: 1 | 2;
  t: TFunction;
};

export const REVEAL_ROW_TEST_ID = 'onboarding.reveal-row';

const ROWS: ViewStyle = { gap: space.x2 };
const LINE: ViewStyle = { flexDirection: 'row', gap: space.x2 };
const CELL: ViewStyle = { flex: 1, minWidth: 0 };
const CARD: ViewStyle = {
  flex: 1,
  justifyContent: 'center',
  paddingVertical: space.x2,
  paddingHorizontal: space.x3,
  borderRadius: radius.row,
};

/** What keeps a place that shows nothing yet out of a screen reader's way. */
export const HELD = {
  'aria-hidden': true,
  accessibilityElementsHidden: true,
  importantForAccessibility: 'no-hide-descendants',
} as const;

type CardProps = { name: string; level: string; shown: boolean };

/** One district: its name and, under it, its level. It rises into its place as the map draws it. */
function DistrictCard({ name, level, shown }: CardProps): JSX.Element {
  const theme = useTheme();
  const raised = useElevation('raised');
  const rise = useRise(shown, motion.distance.riseIncoming, motion.duration.revealStep);
  return (
    <Animated.View
      style={[CARD, { backgroundColor: theme.color.surface }, raised, rise]}
      {...(shown
        ? {
            accessible: true,
            role: 'group' as const,
            'aria-label': `${name}, ${level}`,
            testID: REVEAL_ROW_TEST_ID,
          }
        : HELD)}
    >
      <Text role="label" numberOfLines={2}>
        {name}
      </Text>
      <Text role="caption" tone="secondary">
        {level}
      </Text>
    </Animated.View>
  );
}

/**
 * SCR-onboarding-reveal: the person's districts, a card each, in the order the view-model gives
 * them, one or two in a line. Every place is there from the start, so nothing moves as they arrive.
 * A card is read, not pressed.
 */
export function RevealRows({ rows, isShown, columns, t }: RevealRowsProps): JSX.Element {
  const lines = Array.from({ length: Math.ceil(rows.length / columns) }, (_, line) =>
    rows.slice(line * columns, (line + 1) * columns),
  );
  return (
    <View style={ROWS}>
      {lines.map((line) => (
        <View key={line[0]?.id} style={LINE}>
          {line.map((row) => (
            <View key={row.id} style={CELL}>
              <DistrictCard
                name={row.name}
                level={revealRowLevel(row.level, t)}
                shown={isShown(row)}
              />
            </View>
          ))}
          {line.length < columns ? <View style={CELL} /> : null}
        </View>
      ))}
    </View>
  );
}
