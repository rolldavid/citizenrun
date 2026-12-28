import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { size, space } from '@/ui/tokens';

import { useLargerText } from './crowded-beside';
import { Icon } from './icon';
import { useLineTarget } from './line-target';
import { Pressable } from './pressable';
import { ROW_OUTSET } from './row-room';
import { Text } from './text';
import { WordSpace } from './word-space';

export type QuietRowProps = {
  /** What kind of fact it is, before its words; null where the words say it. */
  label: string | null;
  text: string;
  /** What a screen reader hears; without it the label and the words. */
  name?: string;
  /** Default 'row': a full target high. 'line': as high as its words, for one line among others. */
  form?: 'row' | 'line';
  /** Opens the source. */
  onPress: () => void;
  testID: string;
};

const LINE: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  // The box is as wide as its words, so the chevron stands right after them.
  alignSelf: 'flex-start',
  maxWidth: '100%',
  gap: space.x1,
};
const LINE_WORDS: ViewStyle = { flexShrink: 1, minWidth: 0 };
const ROW: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  minHeight: size.target,
  paddingVertical: space.x1,
  gap: space.x2,
};
const WORDS: ViewStyle = { flex: 1, minWidth: 0 };
// Where there is room the labels of several rows are one column, and their words another.
const BESIDE: ViewStyle = { ...WORDS, flexDirection: 'row', gap: space.x4 };
const LABEL: ViewStyle = { width: size.target * 3 };

/**
 * C-QuietRow: one short fact in calm type, one press from its source. What kind of fact it is stands
 * over its words in the quieter tone, and beside them where the window is wide. It fills no ground of
 * its own but under a pointer or a finger, and its words wrap where they are long. As a 'line' it is
 * the words alone with a small chevron right after them.
 */
export function QuietRow({
  label,
  text,
  name,
  form = 'row',
  onPress,
  testID,
}: QuietRowProps): JSX.Element {
  const drawn = useLineTarget('caption', 'text');
  const layout = useBreakpoint();
  const larger = useLargerText();
  const line = form === 'line';
  const beside = !line && label !== null && layout.breakpoint !== 'compact' && !larger;
  return (
    <Pressable
      role="button"
      label={name ?? (label === null ? text : `${label} ${text}`)}
      hover="fill"
      feedback="fill"
      outset={ROW_OUTSET}
      {...(line ? { drawn } : {})}
      onPress={onPress}
      testID={testID}
    >
      <View style={line ? LINE : ROW}>
        <View style={line ? LINE_WORDS : beside ? BESIDE : WORDS}>
          {label === null ? null : (
            <View style={beside ? LABEL : null}>
              <Text role={beside ? 'caption' : 'meta'} tone="secondary">
                {label}
              </Text>
            </View>
          )}
          {label === null ? null : <WordSpace />}
          <View style={beside ? WORDS : null}>
            <Text role="caption">{text}</Text>
          </View>
        </View>
        <Icon name="chevronRight" size="small" tone="secondary" />
      </View>
    </Pressable>
  );
}
