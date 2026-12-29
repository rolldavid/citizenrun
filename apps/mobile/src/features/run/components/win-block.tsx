import { formatNumber } from '@citizenrun/shared';
import type { JSX } from 'react';
import { View } from 'react-native';

import { BigNumber } from '@/ui/components/big-number';
import { GroupCard } from '@/ui/components/group-card';
import { Notice } from '@/ui/components/notice';
import { SectionHeader } from '@/ui/components/section-header';
import { Text } from '@/ui/components/text';
import { toDisplayValue } from '@/ui/display-value';

import { UNDER } from './run-plan-parts';
import type { BlockProps } from './run-plan-parts';

/**
 * Block 10: the votes it takes to win, and where the race is decided. Nothing where the number is not
 * known and the race is not decided in its primary.
 */
export function WinBlock({ data, t, ctx }: BlockProps): JSX.Element | null {
  const { votesToWin, votesEstimated, decidedIn } = data.plan.winNumber;
  const value = toDisplayValue(
    { value: votesToWin, meta: null },
    (votes) => formatNumber(votes, ctx.locale),
    votesEstimated,
  );
  const primary = decidedIn === 'primary';
  if (value.text === null && !primary) {
    return null;
  }
  return (
    <View>
      <SectionHeader label={t('run:section.win')} />
      {value.text === null ? null : (
        <GroupCard>
          <BigNumber
            size="display"
            value={value}
            label={t('run:win.label')}
            itemKey={`run:${data.declaration.id}:win`}
            accessibilityLabel={
              value.about
                ? t('run:win.accessibleAbout', { value: value.text })
                : t('run:win.accessible', { value: value.text })
            }
            testID="run.win"
          />
          <View style={UNDER}>
            <Text role="caption" tone="secondary">
              {t('run:win.context')}
            </Text>
          </View>
        </GroupCard>
      )}
      {primary ? (
        <View style={value.text === null ? null : UNDER}>
          <Notice kind="info" text={t('office:lean.primaryDecides')} testID="run.win-primary" />
        </View>
      ) : null}
    </View>
  );
}
