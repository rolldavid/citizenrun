import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useTheme } from '@/ui/theme';
import { size, space, textScale } from '@/ui/tokens';

import { WordSpace } from './fact-row';
import { FigureCard } from './figure-head';
import { Tag } from './tag';
import { Text } from './text';

/** One half of a track record: a figure under its label, and the lines that say what it is of. */
export type TrackRecordHalf = {
  label: string;
  /** Null reads "not known yet". */
  figure: string | null;
  lines: readonly string[];
};

export type TrackRecordProps = {
  /** Names the two figures for a screen reader. */
  label: string;
  /** Votes cast in current and earlier offices; null while no one's votes are shown. */
  votes: TrackRecordHalf | null;
  /** The money of one campaign period; null while no one's money is shown. */
  money: TrackRecordHalf | null;
  /** 'card' on a person's own page; 'row' under a person's row in a list. */
  form: 'card' | 'row';
  testID: string;
};

const HALVES: ViewStyle = { flexDirection: 'row', gap: space.x4 };
const STACKED: ViewStyle = { gap: space.x3 };
const HALF: ViewStyle = { flexGrow: 1, flexShrink: 1, flexBasis: 0, minWidth: 0 };
const VALUE: ViewStyle = { marginTop: space.pip, alignItems: 'flex-start' };
const LINE: ViewStyle = { marginTop: space.pip };
// Under a row the figures start where the row's words do, past its small avatar, as the lines under
// them do; a phone has no room for that beside two figures, and starts them at the row's own edge.
const ROW: ViewStyle = { paddingHorizontal: space.rowPadding, paddingVertical: space.x1 };
const ROW_WIDE: ViewStyle = {
  ...ROW,
  paddingLeft: space.rowPadding + size.avatar.sm + space.x3,
};

function Half({ half, stacked }: { half: TrackRecordHalf; stacked: boolean }): JSX.Element {
  return (
    <View style={stacked ? null : HALF}>
      <Text role="caption" tone="secondary">
        {half.label}
      </Text>
      <WordSpace />
      <View style={VALUE}>
        {half.figure === null ? (
          <Tag variant="unknown" />
        ) : (
          <Text role="numeralHeading" tabular={true}>
            {half.figure}
          </Text>
        )}
      </View>
      {half.lines.map((line) => (
        <View key={line} style={LINE}>
          <WordSpace />
          <Text role="caption" tone="secondary">
            {line}
          </Text>
        </View>
      ))}
    </View>
  );
}

/**
 * C-TrackRecord: a person's record in two figures, votes and money, the same for everyone listed. A
 * figure that is not known keeps its place and says so. Nothing ranks a person or compares two:
 * there is no bar, no color and no order but the page's own.
 */
export function TrackRecord({
  label,
  votes,
  money,
  form,
  testID,
}: TrackRecordProps): JSX.Element | null {
  const theme = useTheme();
  const layout = useBreakpoint();
  const stacked = Math.max(layout.fontScale, theme.textScale) >= textScale.tightFrom;
  const compact = layout.breakpoint === 'compact';
  if (votes === null && money === null) {
    return null;
  }
  const halves = (
    <View style={stacked ? STACKED : HALVES}>
      {votes === null ? null : <Half half={votes} stacked={stacked} />}
      {money === null ? null : <Half half={money} stacked={stacked} />}
    </View>
  );
  return (
    <View role="group" aria-label={label} testID={testID}>
      {form === 'card' ? (
        <FigureCard>{halves}</FigureCard>
      ) : (
        <View style={compact ? ROW : ROW_WIDE}>{halves}</View>
      )}
    </View>
  );
}
