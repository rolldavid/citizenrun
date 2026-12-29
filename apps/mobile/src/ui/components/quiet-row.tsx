import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { size, space } from '@/ui/tokens';

import { useLargerText } from './crowded-beside';
import { Text } from './text';
import { WordSpace } from './word-space';

export type QuietRowProps = {
  /** What kind of fact it is, before its words. */
  label: string;
  text: string;
  testID: string;
};

const ROW: ViewStyle = { paddingVertical: space.x1 };
// Where there is room the labels of several rows are one column, and their words another.
const BESIDE: ViewStyle = { ...ROW, flexDirection: 'row', gap: space.x4 };
const LABEL: ViewStyle = { width: size.target * 3 };
const WORDS: ViewStyle = { flex: 1, minWidth: 0 };

/**
 * C-QuietRow: one short fact in calm type. What kind of fact it is stands over its words in the
 * quieter tone, and beside them where the window is wide. Its words wrap where they are long, and
 * nothing in it can be pressed.
 */
export function QuietRow({ label, text, testID }: QuietRowProps): JSX.Element {
  const layout = useBreakpoint();
  const larger = useLargerText();
  const beside = layout.breakpoint !== 'compact' && !larger;
  return (
    <View style={beside ? BESIDE : ROW} accessible={true} testID={testID}>
      <View style={beside ? LABEL : null}>
        <Text role={beside ? 'caption' : 'meta'} tone="secondary">
          {label}
        </Text>
      </View>
      <WordSpace />
      <View style={beside ? WORDS : null}>
        <Text role="caption">{text}</Text>
      </View>
    </View>
  );
}
