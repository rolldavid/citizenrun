import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { useTheme } from '@/ui/theme';
import { radius, rule, size, space } from '@/ui/tokens';

import { Tag } from './tag';
import { Text } from './text';

export type LeanBarProps = {
  /** Lean in points from the raw figure: positive leans to the leading label. Null: not known. */
  points: number | null;
  /** The figure `leanLabel` gives ("D+12", "Even"); null only with `points` null. */
  text: string | null;
  /** True when the figure is an estimate: "Approximate" stands beside it. */
  approximate: boolean;
  /** The party word at the start end, the side positive points lean to. */
  leadingLabel: string;
  /** The party word at the far end, the side negative points lean to. */
  trailingLabel: string;
  /** The whole sentence a screen reader hears: "Leans Democratic by 12 points." */
  accessibilityLabel: string;
  testID?: string;
};

const FIGURE_ROW: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'baseline',
  flexWrap: 'wrap',
  columnGap: space.x2,
};
const BAR: ViewStyle = {
  flexDirection: 'row',
  height: size.progress,
  marginTop: space.x2,
  borderWidth: rule.control,
  borderRadius: radius.full,
  overflow: 'hidden',
};
const FILL: ViewStyle = { height: '100%', borderRadius: radius.full };
const LABELS: ViewStyle = {
  flexDirection: 'row',
  justifyContent: 'space-between',
  gap: space.x3,
  marginTop: space.x1,
};
const TRAILING: ViewStyle = { flexShrink: 1, alignItems: 'flex-end' };
const LEADING: ViewStyle = { flexShrink: 1 };

/**
 * The share of the bar the leading side fills, in percent: half the bar, and half a percent more
 * for each point of lean, up to all of it (PC6A-15). It reads the raw points, not the rounded
 * figure.
 */
function leanShare(points: number): number {
  return Math.min(Math.max(50 + Math.abs(points) / 2, 50), 100);
}

/**
 * C-LeanBar: how the district votes, with no party color (PC6A-15). The figure stands above the
 * end that leads, "Approximate" beside it for an estimate; under it one round bar in its outline,
 * filled in the brand color from the leading end, whichever party that is; under the bar the two
 * party words at their ends. A lean nobody knows is the unknown tag alone. A screen reader hears
 * one element, the caller's sentence.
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
  const { t } = useTranslation('common');
  if (__DEV__ && points !== null && text === null) {
    throw new Error('A lean bar with points needs the figure leanLabel gives');
  }

  const toStart = points === null || points >= 0;
  const leadingEnd: ViewStyle = { justifyContent: toStart ? 'flex-start' : 'flex-end' };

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
            <View style={[FIGURE_ROW, leadingEnd]}>
              <Text role="numeralHeading">{text}</Text>
              {approximate ? (
                <Text role="caption" tone="secondary">
                  {t('lean.approximate')}
                </Text>
              ) : null}
            </View>
            <View style={[BAR, leadingEnd, { borderColor: theme.color.rule }]}>
              <View
                style={[
                  FILL,
                  { width: `${String(leanShare(points))}%`, backgroundColor: theme.color.brand },
                ]}
              />
            </View>
            <View style={LABELS}>
              <View style={LEADING}>
                <Text role="caption">{leadingLabel}</Text>
              </View>
              <View style={TRAILING}>
                <Text role="caption">{trailingLabel}</Text>
              </View>
            </View>
          </>
        )}
      </View>
    </View>
  );
}
