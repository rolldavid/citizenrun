import { typeRoles } from '@citizenrun/shared';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useTheme } from '@/ui/theme';
import { radius, size, space } from '@/ui/tokens';

import { Pressable } from './pressable';
import { Text } from './text';

export type StatRowProps = {
  /**
   * One figure each. `count` is the number as it is written, `word` what it counts, and `text` the
   * two as one whole sentence, "31 followers", which is the accessible name of a figure that is
   * pressed.
   */
  stats: readonly {
    id: string;
    count: string;
    word: string;
    text: string;
    href?: string;
    onPress?: () => void;
  }[];
  /** The ids a screen names for its stats that are targets, by stat id (D-522). */
  partTestIDs?: Partial<Record<string, string>>;
  testID: string;
};

const ROW: ViewStyle = {
  flexDirection: 'row',
  flexWrap: 'wrap',
  alignItems: 'center',
  columnGap: space.x8,
  rowGap: space.x2,
};
// Beside a phone's photo the figures share the room evenly.
const SPREAD: ViewStyle = {
  flexDirection: 'row',
  flexWrap: 'wrap',
  alignItems: 'center',
  justifyContent: 'space-around',
  columnGap: space.x2,
  rowGap: space.x2,
};
const STACK: ViewStyle = { alignItems: 'center' };

/** Between a number and its word, for whoever hears the row or copies it. */
const SPACE = ' ';

/**
 * C-StatRow: a profile's figures, each a bold number with its word. On a phone the word stands
 * under its number and the figures share the row; from medium up a number and its word stand on
 * one line. A figure with an address is a link and one with a press handler alone is a button,
 * each a full target round its words; a figure with neither is plain text.
 */
export function StatRow({ stats, partTestIDs, testID }: StatRowProps): JSX.Element {
  const theme = useTheme();
  const layout = useBreakpoint();
  const stacked = layout.breakpoint === 'compact';
  const scale = theme.textScale * layout.fontScale;
  // The lines of a figure at the text size in use: what its press target is drawn as high as.
  const lines = stacked
    ? typeRoles.bodyStrong.lineHeight + typeRoles.caption.lineHeight
    : typeRoles.bodyStrong.lineHeight;
  return (
    <View style={stacked ? SPREAD : ROW} testID={testID}>
      {stats.map((stat) => {
        const words = stacked ? (
          <View style={STACK}>
            <Text role="bodyStrong" tabular={true} align="center">
              {stat.count}
              {SPACE}
            </Text>
            <Text role="caption" align="center">
              {stat.word}
            </Text>
          </View>
        ) : (
          <Text role="bodyStrong" tabular={true}>
            {stat.count}
            {SPACE}
            <Text role="body">{stat.word}</Text>
          </Text>
        );
        const target = {
          label: stat.text,
          drawn: { width: size.target, height: lines * scale },
          radius: radius.small,
          testID: partTestIDs?.[stat.id] ?? `${testID}-${stat.id}`,
        };
        if (stat.href !== undefined) {
          return (
            <Pressable
              key={stat.id}
              role="link"
              href={stat.href}
              {...(stat.onPress === undefined ? {} : { onPress: stat.onPress })}
              {...target}
            >
              {words}
            </Pressable>
          );
        }
        if (stat.onPress !== undefined) {
          return (
            <Pressable key={stat.id} role="button" onPress={stat.onPress} {...target}>
              {words}
            </Pressable>
          );
        }
        return (
          // One element for the phone's screen reader: the number, then its word.
          <View key={stat.id} accessible={true}>
            {words}
          </View>
        );
      })}
    </View>
  );
}
