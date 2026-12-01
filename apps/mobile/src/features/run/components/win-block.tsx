import { formatNumber } from '@citizenrun/shared';
import type { JSX } from 'react';
import { View } from 'react-native';

import { BigNumber } from '@/ui/components/big-number';
import { GroupCard } from '@/ui/components/group-card';
import { Notice } from '@/ui/components/notice';
import { SectionHeader } from '@/ui/components/section-header';
import { SourceLink } from '@/ui/components/source-link';
import { Text } from '@/ui/components/text';
import { toDisplayValue } from '@/ui/display-value';
import { sourceDomain } from '@/ui/present';

import { winSourceText } from './present-run-plan';
import { SOURCE, UNDER } from './run-plan-parts';
import type { BlockProps } from './run-plan-parts';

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
        {votesLow === null || votesHigh === null ? null : (
          <View style={UNDER}>
            <Text role="caption" tone="secondary" testID="run.win-range">
              {t('run:win.range', {
                low: formatNumber(votesLow, ctx.locale),
                high: formatNumber(votesHigh, ctx.locale),
              })}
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
