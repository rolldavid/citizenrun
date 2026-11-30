import type { TFunction } from '@citizenrun/shared';
import type { JSX } from 'react';
import { View } from 'react-native';

import { GroupCard } from '@/ui/components/group-card';
import { LeanBar } from '@/ui/components/lean-bar';
import { Notice } from '@/ui/components/notice';
import { SectionHeader } from '@/ui/components/section-header';

import { UNDER } from './office-facts';
import { OFFICE_TEST_IDS } from './office-test-ids';
import type { LeanProps } from './present-office-scores';

export type OfficeLeanProps = {
  /** The page draws the block only for an office with a lean to show. */
  lean: LeanProps;
  t: TFunction;
};

/**
 * Block 9: how the district votes, as the lean bar on one card, and under it the notice that says
 * the primary decides the seat when it does.
 */
export function OfficeLean({ lean, t }: OfficeLeanProps): JSX.Element {
  return (
    <View>
      <SectionHeader label={t('office:section.lean')} />
      <GroupCard>
        <LeanBar {...lean.bar} />
      </GroupCard>
      {lean.primaryDecides ? (
        <View style={UNDER}>
          <Notice
            kind="info"
            text={t('office:lean.primaryDecides')}
            testID={OFFICE_TEST_IDS.leanPrimaryDecides}
          />
        </View>
      ) : null}
    </View>
  );
}
