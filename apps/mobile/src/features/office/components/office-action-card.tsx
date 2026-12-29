import type { TFunction } from '@citizenrun/shared';
import type { JSX, ReactNode } from 'react';
import { View } from 'react-native';

import type { OfficeReadyData } from '@/features/office/view-models/office.types';
import type { DiscussForm } from '@/lib/discuss-slot';
import { ActionRow } from '@/ui/components/action-row';
import { GroupCard } from '@/ui/components/group-card';

import { OFFICE_TEST_IDS } from './office-test-ids';
import { presentActions } from './present-office';

/** The action card of the wide layout, beside the page: what a person can do here. */
export function OfficeActionCard({
  data,
  discuss,
  t,
}: {
  data: OfficeReadyData;
  discuss: ((form: DiscussForm) => ReactNode) | null;
  t: TFunction;
}): JSX.Element {
  return (
    <View testID={OFFICE_TEST_IDS.actionCard}>
      <GroupCard>
        <ActionRow
          {...presentActions(data.office, data.actions, t)}
          layout="stacked"
          discuss={discuss}
        />
      </GroupCard>
    </View>
  );
}
