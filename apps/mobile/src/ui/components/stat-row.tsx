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
  /** Each `text` is one whole sentence with its count: "31 followers". */
  stats: readonly { id: string; text: string; href?: string; onPress?: () => void }[];
  /** The ids a screen names for its stats that are targets, by stat id (D-522). */
  partTestIDs?: Partial<Record<string, string>>;
  testID: string;
};

/** Between two counts on one line. */
const DOT = '·';

const ROW: ViewStyle = { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center' };
// A count keeps the dot after it, so a line that wraps never starts with one.
const STAT: ViewStyle = { flexDirection: 'row', alignItems: 'center' };
const DOT_ROOM: ViewStyle = { marginHorizontal: space.x1 };

/**
 * C-StatRow: a profile's counts in one quiet line, with a middle dot between them, wrapping where
 * they do not fit. A count with an address is a link and one with a press handler alone is a
 * button, each a full target round its words; a count with neither is plain text. The figures are
 * never set heavier than the words beside them.
 */
export function StatRow({ stats, partTestIDs, testID }: StatRowProps): JSX.Element {
  const theme = useTheme();
  const layout = useBreakpoint();
  // One line of a count at the text size in use: what its press target is drawn as high as.
  const line = typeRoles.label.lineHeight * theme.textScale * layout.fontScale;
  return (
    <View style={ROW} testID={testID}>
      {stats.map((stat, at) => {
        const words = (
          <Text role="label" tabular={true}>
            {stat.text}
          </Text>
        );
        const target = {
          label: stat.text,
          drawn: { width: size.target, height: line },
          radius: radius.small,
          testID: partTestIDs?.[stat.id] ?? `${testID}-${stat.id}`,
        };
        return (
          <View key={stat.id} style={STAT}>
            {stat.href !== undefined ? (
              <Pressable
                role="link"
                href={stat.href}
                {...(stat.onPress === undefined ? {} : { onPress: stat.onPress })}
                {...target}
              >
                {words}
              </Pressable>
            ) : stat.onPress !== undefined ? (
              <Pressable role="button" onPress={stat.onPress} {...target}>
                {words}
              </Pressable>
            ) : (
              words
            )}
            {at === stats.length - 1 ? null : (
              <View style={DOT_ROOM}>
                <Text role="label" tone="secondary" hidden={true}>
                  {DOT}
                </Text>
              </View>
            )}
          </View>
        );
      })}
    </View>
  );
}
