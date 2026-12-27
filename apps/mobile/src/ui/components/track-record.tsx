import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useTheme } from '@/ui/theme';
import { numeralWidth } from '@/ui/numeral-width';
import { size, space, textScale } from '@/ui/tokens';

import { WordSpace } from './fact-row';
import { FigureCard } from './figure-head';
import { Tag } from './tag';
import { Text } from './text';

/** One half of a track record: a figure under its label, and the lines that say what it is of. */
export type TrackRecordHalf = {
  label: string;
  /** Null reads "not known yet", or the words of `missing`. */
  figure: string | null;
  missing?: string;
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

const HALVES: ViewStyle = {
  flexDirection: 'row',
  flexWrap: 'wrap',
  columnGap: space.x4,
  rowGap: space.x3,
};
const STACKED: ViewStyle = { gap: space.x3 };
const HALF: ViewStyle = { flexGrow: 1, flexShrink: 1, flexBasis: 0 };
const VALUE: ViewStyle = { marginTop: space.pip, alignItems: 'flex-start' };
const LINE: ViewStyle = { marginTop: space.pip };
// Under a row the figures start where the row's words do, past its small avatar, as the lines under
// them do; a phone has no room for that beside two figures, and starts them at the row's own edge.
const ROW: ViewStyle = { paddingHorizontal: space.rowPadding, paddingVertical: space.x1 };
const ROW_WIDE: ViewStyle = {
  ...ROW,
  paddingLeft: space.rowPadding + size.avatar.sm + space.x3,
};

/** One half; `room` is its least width, and null where the halves stand one under another. */
function Half({ half, room }: { half: TrackRecordHalf; room: number | null }): JSX.Element {
  // One element for a phone's screen reader. Two halves side by side are otherwise read across: both
  // labels, then both figures.
  return (
    <View style={room === null ? null : [HALF, { minWidth: room }]} accessible={true}>
      <Text role="caption" tone="secondary">
        {half.label}
      </Text>
      <WordSpace />
      <View style={VALUE}>
        {half.figure === null ? (
          <Tag variant="unknown" {...(half.missing === undefined ? {} : { label: half.missing })} />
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
 * figure that is not known keeps its place and says so; on a person's own page with neither known the
 * two are quiet lines and no card. Nothing ranks a person or compares two:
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
  const { t } = useTranslation('common');
  const scale = Math.max(layout.fontScale, theme.textScale);
  const stacked = scale >= textScale.tightFrom;
  // A figure too long for its half takes a row of its own. The two halves ask for the same room: a
  // phone gives one that asks for less the narrower half.
  const room = stacked
    ? null
    : Math.max(...[votes, money].map((half) => numeralWidth(half?.figure ?? '', scale)));
  const compact = layout.breakpoint === 'compact';
  if (votes === null && money === null) {
    return null;
  }
  const known = [votes, money].some((half) => half !== null && half.figure !== null);
  if (form === 'card' && !known) {
    // With neither known there is no figure to set large: a person's own page says both quietly.
    return (
      <View role="group" aria-label={label} testID={testID}>
        {[votes, money].map((half) =>
          half === null ? null : (
            <View key={half.label} accessible={true}>
              {[
                t('ui.factRow.label', {
                  label: half.label,
                  value: half.missing ?? t('notKnownYet'),
                }),
                ...half.lines,
              ].map((line) => (
                <Text key={line} role="caption" tone="secondary">
                  {line}
                </Text>
              ))}
            </View>
          ),
        )}
      </View>
    );
  }
  const halves = (
    <View style={stacked ? STACKED : HALVES}>
      {votes === null ? null : <Half half={votes} room={room} />}
      {money === null ? null : <Half half={money} room={room} />}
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
