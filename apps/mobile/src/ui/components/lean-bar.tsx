import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useTheme } from '@/ui/theme';
import { radius, rule, size, space, textScale } from '@/ui/tokens';

import { Tag } from './tag';
import { Text } from './text';

export type LeanBarProps = {
  /** Lean in points from the raw figure: positive leans to the leading label. Null: not known. */
  points: number | null;
  /** The figure `leanLabel` gives ("D+12", "Even"); null only with `points` null. */
  text: string | null;
  /** True when the figure is an estimate: "Approximate" stands beside it. */
  approximate: boolean;
  /** The words of the start side, the one positive points lean to: "More Democratic". */
  leadingLabel: string;
  /** The words of the far side, the one negative points lean to: "More Republican". */
  trailingLabel: string;
  /** The whole sentence a screen reader hears: "Leans Democratic by 12 points." */
  accessibilityLabel: string;
  testID?: string;
};

/** The disc's side, the ring of its card's ground around it, and how far the tick stands past the track. */
const DISC = space.x4 + space.pip;
const DISC_RING = rule.focus;
const TICK_WIDTH = space.pip;
const TICK_PAST = space.x1;
/** Half the bar in points: a lean of 50 points or more stands at the bar's end. */
const HALF_BAR = 50;

// The two sides and the figure between them. At large text the figure takes a line of its own over
// the sides, so no word is cut.
const HEAD: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'baseline',
  justifyContent: 'space-between',
  gap: space.x2,
};
const SIDE: ViewStyle = { flex: 1, minWidth: 0 };
const FIGURE: ViewStyle = { alignItems: 'center' };
const TRACK: ViewStyle = {
  height: size.progress,
  marginTop: space.x4,
  marginBottom: space.x3,
  borderRadius: radius.full,
};
const TICK: ViewStyle = {
  position: 'absolute',
  left: '50%',
  top: -TICK_PAST,
  bottom: -TICK_PAST,
  width: TICK_WIDTH,
  marginLeft: -TICK_WIDTH / 2,
};
// The ring is the disc's own border, so the disc keeps its size inside it.
const MARK_SIDE = DISC + 2 * DISC_RING;
const MARK: ViewStyle = {
  position: 'absolute',
  top: (size.progress - MARK_SIDE) / 2,
  width: MARK_SIDE,
  height: MARK_SIDE,
  marginLeft: -MARK_SIDE / 2,
  borderWidth: DISC_RING,
  borderRadius: radius.full,
};

/**
 * Where the disc stands along the bar, in percent: the middle for an even district, half the bar
 * for each 50 points of lean, and never past an end. It reads the raw points, not the rounded
 * figure. Positive points lean to the start.
 */
function leanPlace(points: number): number {
  return HALF_BAR - Math.min(Math.max(points, -HALF_BAR), HALF_BAR);
}

/**
 * C-LeanBar: how the district votes, with no party color and no fill (PC6A-15): a neutral track with
 * a tick at its middle and one disc in the text's color where the district stands. Over it the two
 * sides, each named, and the figure between them; under it "Approximate" where the figure is an
 * estimate. A lean nobody knows is the unknown tag alone. A screen reader hears one element, the
 * caller's sentence.
 */
export function LeanBar({
  points,
  text,
  approximate,
  leadingLabel,
  trailingLabel,
  accessibilityLabel,
  testID,
}: LeanBarProps): JSX.Element {
  const theme = useTheme();
  const layout = useBreakpoint();
  const { t } = useTranslation('common');
  if (__DEV__ && points !== null && text === null) {
    throw new Error('A lean bar with points needs the figure leanLabel gives');
  }

  // The same answer the page's tiles give themselves at large text.
  const stacked = Math.max(layout.fontScale, theme.textScale) >= textScale.tightFrom;
  const figure = (
    <View style={FIGURE}>
      <Text role="heading">{text}</Text>
    </View>
  );

  return (
    <View accessible={true} role="img" aria-label={accessibilityLabel} testID={testID}>
      <View
        aria-hidden={true}
        accessibilityElementsHidden={true}
        importantForAccessibility="no-hide-descendants"
      >
        {points === null || text === null ? (
          <Tag variant="unknown" />
        ) : (
          <>
            {stacked ? figure : null}
            <View style={HEAD}>
              <View style={SIDE}>
                <Text role="label" tone="secondary">
                  {leadingLabel}
                </Text>
              </View>
              {stacked ? null : figure}
              <View style={SIDE}>
                <Text role="label" tone="secondary" align="end">
                  {trailingLabel}
                </Text>
              </View>
            </View>
            <View style={[TRACK, { backgroundColor: theme.color.track }]}>
              <View style={[TICK, { backgroundColor: theme.color.rule }]} />
              <View
                style={[
                  MARK,
                  {
                    left: `${String(leanPlace(points))}%`,
                    backgroundColor: theme.color.text,
                    borderColor: theme.color.surface,
                  },
                ]}
              />
            </View>
            {approximate ? (
              <Text role="caption" tone="secondary">
                {t('lean.approximate')}
              </Text>
            ) : null}
          </>
        )}
      </View>
    </View>
  );
}
