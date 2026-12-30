import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useTheme } from '@/ui/theme';
import { radius, size, space, textScale } from '@/ui/tokens';

import { Icon } from './icon';
import { Pressable } from './pressable';
import { ROW_OUTSET } from './row-room';
import { Text } from './text';
import { WordSpace } from './word-space';

export type BarRowProps = {
  /** What the row is of: a committee, a topic, a side, a vote's title. */
  title: string;
  /** At the right of the title: an amount, a count, "Yes". Null leaves its place to the title. */
  figure: string | null;
  /** Look only. Default 'strong'. 'quiet': a count that belongs to the title. */
  figureTone?: 'strong' | 'quiet';
  /** Calm lines under the title: a side in words, a day. */
  lines?: readonly { text: string; quiet: boolean }[];
  /** How long the thin bar under the words is, from 0 to 1; null draws none. */
  share?: number | null;
  /** Look only. Default 'thin'. 'thick': the one or two bars of a card of its own. */
  bar?: 'thin' | 'thick';
  /** What opens behind the row; without it nothing in the row can be pressed. */
  onPress?: () => void;
  href?: string;
  /** What a screen reader hears; without it the words of the row in their order. */
  said?: string;
  testID: string;
};

const ROW: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  gap: space.x2,
  minHeight: size.listRowMin,
  paddingVertical: space.x2 + space.pip,
};
const WORDS: ViewStyle = { flex: 1, minWidth: 0 };
const HEAD: ViewStyle = {
  flexDirection: 'row',
  // The title's first line stands on the figure's baseline, however many lines it takes.
  alignItems: 'baseline',
  justifyContent: 'space-between',
  gap: space.x3,
};
const HEAD_STACKED: ViewStyle = { gap: space.pip };
const TITLE: ViewStyle = { flexShrink: 1, minWidth: 0 };
const FIGURE: ViewStyle = { flexShrink: 0, maxWidth: '60%' };
const LINE: ViewStyle = { marginTop: space.pip };
const TRACK: ViewStyle = { marginTop: space.x2, borderRadius: radius.full, overflow: 'hidden' };
// A share too small to see is still drawn as a point: an empty track says none.
const FILL: ViewStyle = { height: '100%', minWidth: space.x1, borderRadius: radius.full };

/** One share of a track, in the brand color whatever it is of: no color tells two bars apart. */
export function ShareBar({ share, height }: { share: number; height: number }): JSX.Element {
  const theme = useTheme();
  return (
    <View aria-hidden={true} style={[TRACK, { height, backgroundColor: theme.color.track }]}>
      {share <= 0 ? null : (
        <View
          style={[
            FILL,
            {
              width: `${String(Math.min(share, 1) * 100)}%`,
              backgroundColor: theme.color.brandText,
            },
          ]}
        />
      )}
    </View>
  );
}

/**
 * C-BarRow: one row to scan inside a card: a title with its figure at the right, a calm line or two,
 * and a thin bar that compares it with the rows round it. What the row has to say in full opens behind
 * it. The bar says nothing the words do not, so a screen reader does not meet it. At large text the
 * figure stands under the title.
 */
export function BarRow({
  title,
  figure,
  figureTone = 'strong',
  lines = [],
  share = null,
  bar = 'thin',
  onPress,
  href,
  said,
  testID,
}: BarRowProps): JSX.Element {
  const theme = useTheme();
  const layout = useBreakpoint();
  const stacked = Math.max(layout.fontScale, theme.textScale) >= textScale.tightFrom;
  const opens = onPress !== undefined || href !== undefined;
  // In the order drawn, so a person who says what they read reaches the row (WCAG 2.5.3).
  const name = said ?? [title, figure, ...lines.map(({ text }) => text)].filter(Boolean).join('. ');
  const words = (
    <View style={ROW}>
      <View style={WORDS}>
        <View style={stacked ? HEAD_STACKED : HEAD}>
          <View style={TITLE}>
            <Text role="label">{title}</Text>
          </View>
          {figure === null ? null : <WordSpace />}
          {figure === null ? null : (
            <View style={FIGURE}>
              {figureTone === 'quiet' ? (
                <Text role="caption" tone="secondary" tabular={true}>
                  {figure}
                </Text>
              ) : (
                <Text role="label" tabular={true}>
                  {figure}
                </Text>
              )}
            </View>
          )}
        </View>
        {lines.map(({ text, quiet }) => (
          <View key={text} style={LINE}>
            <WordSpace />
            <Text role="caption" {...(quiet ? { tone: 'secondary' as const } : {})}>
              {text}
            </Text>
          </View>
        ))}
        {share === null ? null : (
          <ShareBar share={share} height={bar === 'thin' ? space.x1 : space.x2 + space.pip} />
        )}
      </View>
      {opens ? <Icon name="chevronRight" size="small" tone="secondary" /> : null}
    </View>
  );
  if (!opens) {
    // One element for a phone's screen reader, which reads the row in one breath.
    return (
      <View
        accessible={true}
        {...(said === undefined ? {} : { 'aria-label': said })}
        testID={testID}
      >
        {words}
      </View>
    );
  }
  return (
    <Pressable
      {...(href === undefined ? { role: 'button' as const } : { role: 'link' as const, href })}
      label={name}
      hover="fill"
      feedback="fill"
      outset={ROW_OUTSET}
      {...(onPress === undefined ? {} : { onPress })}
      testID={testID}
    >
      {words}
    </Pressable>
  );
}
