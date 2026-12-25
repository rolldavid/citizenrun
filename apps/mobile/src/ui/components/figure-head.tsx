import type { JSX, ReactNode } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { elevationStyle } from '@/ui/elevation';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useTheme } from '@/ui/theme';
import { radius, space, textScale } from '@/ui/tokens';

import { WordSpace } from './fact-row';
import { Text } from './text';

export type FigureHeadProps = {
  /** What the figure is of: a committee, a topic; null draws the figure alone. */
  name: string | null;
  /** The level of a name that is a heading; left out, it is text. */
  heading?: 3;
  /** The figure as it was sent, worded; null draws the name alone. */
  figure: string | null;
  /** How long the bar is, from 0 to 1; null draws no bar. */
  share: number | null;
  nameTestID?: string;
  /** What the bar is a share of, under it. A bar with these words stands on a stronger track. */
  shareLabel?: string | null;
};

const CARD: ViewStyle = {
  borderRadius: radius.row,
  paddingVertical: space.x3,
  paddingHorizontal: space.x3 + space.pip,
};
const HEAD: ViewStyle = {
  flexDirection: 'row',
  // The name's first line stands on the figure's baseline, however many lines it takes.
  alignItems: 'baseline',
  justifyContent: 'space-between',
  gap: space.x3,
};
const SHARE_LABEL: ViewStyle = { marginTop: space.x1 };
const HEAD_STACKED: ViewStyle = { gap: space.x1 };
const NAME: ViewStyle = { flexShrink: 1, minWidth: 0 };
const FIGURE: ViewStyle = { flexShrink: 0 };
const TRACK: ViewStyle = {
  height: space.x1,
  marginTop: space.x2,
  borderRadius: radius.full,
  overflow: 'hidden',
};
// A share too small to see is still drawn as a point: an empty track says none.
const FILL: ViewStyle = { height: '100%', minWidth: space.x1, borderRadius: radius.full };

/** The card a figure row stands on: a raised surface with the radius of a row. */
export function FigureCard({ children }: { children: ReactNode }): JSX.Element {
  const theme = useTheme();
  return (
    <View
      style={[CARD, elevationStyle(theme.name, 'raised'), { backgroundColor: theme.color.surface }]}
    >
      {children}
    </View>
  );
}

/**
 * The head of a row that leads with its figure: the name at the left, the figure at the right in
 * number type, and a thin bar under them. The figure and the bar are the text's own ink for every
 * row, whoever it names and whatever it says: no color, icon or weight tells two rows apart. The
 * bar says nothing the sentence under it does not, so a screen reader does not meet it. At large
 * text the figure stands under the name.
 */
export function FigureHead({
  name,
  heading,
  figure,
  share,
  nameTestID,
  shareLabel = null,
}: FigureHeadProps): JSX.Element {
  const theme = useTheme();
  const layout = useBreakpoint();
  const stacked = Math.max(layout.fontScale, theme.textScale) >= textScale.tightFrom;
  return (
    <View>
      <View style={stacked ? HEAD_STACKED : HEAD}>
        {name === null ? null : (
          <View style={NAME}>
            <Text
              role="label"
              selectable={true}
              {...(heading === undefined ? {} : { heading })}
              {...(nameTestID === undefined ? {} : { testID: nameTestID })}
            >
              {name}
            </Text>
          </View>
        )}
        {name === null || figure === null ? null : <WordSpace />}
        {figure === null ? null : (
          <View style={FIGURE}>
            <Text role="numeralHeading" tabular={true}>
              {figure}
            </Text>
          </View>
        )}
      </View>
      {share === null ? null : (
        <View
          aria-hidden={true}
          style={[
            TRACK,
            {
              // An empty bar on the stronger track would look like a full one.
              backgroundColor:
                shareLabel === null || share <= 0 ? theme.color.track : theme.color.rule,
            },
          ]}
        >
          {share <= 0 ? null : (
            <View
              style={[
                FILL,
                {
                  width: `${String(Math.min(share, 1) * 100)}%`,
                  backgroundColor: theme.color.text,
                },
              ]}
            />
          )}
        </View>
      )}
      {shareLabel === null ? null : (
        <View style={SHARE_LABEL}>
          <WordSpace />
          <Text role="caption" selectable={true}>
            {shareLabel}
          </Text>
        </View>
      )}
    </View>
  );
}
