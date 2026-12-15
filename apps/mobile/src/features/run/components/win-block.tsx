import { formatNumber } from '@citizenrun/shared';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { BigNumber } from '@/ui/components/big-number';
import { GroupCard } from '@/ui/components/group-card';
import { Notice } from '@/ui/components/notice';
import { SectionHeader } from '@/ui/components/section-header';
import { SourceLink } from '@/ui/components/source-link';
import { Text } from '@/ui/components/text';
import { toDisplayValue } from '@/ui/display-value';
import { sourceDomain } from '@/ui/present';
import { useTheme } from '@/ui/theme';
import { radius, rule, size, space } from '@/ui/tokens';

import { winSourceText } from './present-run-plan';
import { SOURCE, UNDER } from './run-plan-parts';
import type { BlockProps } from './run-plan-parts';

const SCALE: ViewStyle = {
  marginTop: space.x3,
  marginHorizontal: space.x2,
  justifyContent: 'center',
  height: size.icon.small,
};
const BAND: ViewStyle = { height: size.progress, borderRadius: radius.full };
const DOT: ViewStyle = {
  position: 'absolute',
  width: size.icon.small,
  height: size.icon.small,
  borderRadius: radius.full,
  marginLeft: -size.icon.small / 2,
  borderWidth: rule.panel,
};

/** Mark the estimate within the stated interval. The adjacent text carries all three figures. */
function WinInterval({
  low,
  high,
  estimate,
}: {
  low: number;
  high: number;
  estimate: number | null;
}): JSX.Element | null {
  const { color } = useTheme();
  if (estimate === null || low >= high || estimate < low || estimate > high) return null;
  const position = (estimate - low) / (high - low);
  return (
    <View
      style={SCALE}
      aria-hidden={true}
      accessibilityElementsHidden={true}
      importantForAccessibility="no-hide-descendants"
    >
      <View style={[BAND, { backgroundColor: color.track }]} />
      <View
        style={[
          DOT,
          {
            left: `${String(position * 100)}%`,
            backgroundColor: color.brand,
            borderColor: color.surface,
          },
        ]}
      />
    </View>
  );
}

/**
 * Block 10: the votes it takes to win, the range round the figure, and where the figure comes
 * from. An estimate says "about" and has no source row; no link is ever made up for one.
 */
export function WinBlock({ data, t, ctx }: BlockProps): JSX.Element {
  const { winNumber } = data.plan;
  const { winSource } = data;
  const { votesToWin, votesLow, votesHigh } = winNumber;
  const value = toDisplayValue(
    { value: votesToWin, meta: null },
    (votes) => formatNumber(votes, ctx.locale),
    winNumber.votesEstimated,
  );
  let spoken: string;
  if (value.text === null) {
    spoken = t('run:win.accessibleUnknown');
  } else if (value.about) {
    spoken = t('run:win.accessibleAbout', { value: value.text });
  } else {
    spoken = t('run:win.accessible', { value: value.text });
  }
  const link = winSource === null || sourceDomain(winSource.url) === null ? null : winSource;
  return (
    <View>
      <SectionHeader label={t('run:section.win')} />
      <GroupCard>
        <BigNumber
          size="display"
          value={value}
          label={t('run:win.label')}
          itemKey={`run:${data.declaration.id}:win`}
          accessibilityLabel={spoken}
          testID="run.win"
        />
        {votesLow === null || votesHigh === null || votesLow > votesHigh ? null : (
          <View style={UNDER}>
            <WinInterval low={votesLow} high={votesHigh} estimate={votesToWin} />
            <Text role="caption" tone="secondary" testID="run.win-range">
              {t('run:win.range', {
                low: formatNumber(votesLow, ctx.locale),
                high: formatNumber(votesHigh, ctx.locale),
              })}
            </Text>
          </View>
        )}
        {votesToWin === null ? null : (
          <View style={UNDER}>
            <Text role="caption" tone="secondary">
              {t('run:win.context')}
            </Text>
          </View>
        )}
      </GroupCard>
      {link === null ? null : (
        <View style={SOURCE}>
          {/* The one source row on the plan that opens its link directly: the entry has no confidence. */}
          <SourceLink
            confidence={null}
            text={winSourceText(link, t, ctx)}
            onPress={() => {
              data.onOpenSource(link.url);
            }}
            testID="run.win-source"
          />
        </View>
      )}
      {winNumber.decidedIn === 'primary' ? (
        <View style={UNDER}>
          <Notice kind="info" text={t('office:lean.primaryDecides')} testID="run.win-primary" />
        </View>
      ) : null}
    </View>
  );
}
