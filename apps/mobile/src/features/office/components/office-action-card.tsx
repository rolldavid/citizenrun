import type { CardContext } from '@citizenrun/cards';
import type { TFunction } from '@citizenrun/shared';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import type { OfficeReadyData } from '@/features/office/view-models/office.types';
import { ActionRow } from '@/ui/components/action-row';
import { WordSpace } from '@/ui/components/fact-row';
import { DaysLeftBlock } from '@/ui/components/fact-tile';
import { GroupCard } from '@/ui/components/group-card';
import { Icon } from '@/ui/components/icon';
import { Pressable } from '@/ui/components/pressable';
import { Text } from '@/ui/components/text';
import { radius, size, space } from '@/ui/tokens';

import { useOfficeSheets } from './office-sheets';
import { OFFICE_TEST_IDS } from './office-test-ids';
import { presentActionCard, presentActions } from './present-office';

export type OfficeActionCardProps = { data: OfficeReadyData; t: TFunction; ctx: CardContext };

const CARD: ViewStyle = { gap: space.x4 };
// The day count beside the line that names its date.
const FILING: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  gap: space.x3,
  minHeight: size.target,
};
const WORDS: ViewStyle = { flex: 1, minWidth: 0 };

/**
 * The action card of the wide layout, beside the page: the actions, then when filing closes with the
 * days left, on one raised card. The second is one target that leads to the filing section, which has
 * the hour, the source and whom to ask. What nobody knows is not drawn.
 */
export function OfficeActionCard({ data, t, ctx }: OfficeActionCardProps): JSX.Element {
  const page = useOfficeSheets();
  const { office } = data;
  const { filing } = presentActionCard(office, t, ctx);
  return (
    <View testID={OFFICE_TEST_IDS.actionCard}>
      <GroupCard>
        <View style={CARD}>
          <ActionRow {...presentActions(office, data.actions, t)} layout="stacked" />
          {filing === null ? null : (
            // The count follows the clock: the wrapper is what a journey's screenshot masks.
            <View {...(filing.days === null ? {} : { testID: OFFICE_TEST_IDS.actionCardDaysLive })}>
              <Pressable
                role="button"
                label={[
                  filing.days === null
                    ? null
                    : [filing.days.count, filing.days.words].filter(Boolean).join(' '),
                  filing.head,
                  filing.caution,
                ]
                  .filter((part) => part !== null)
                  .join('. ')}
                radius={radius.small}
                onPress={() => {
                  page.scrollToBlock('filing');
                }}
                testID={OFFICE_TEST_IDS.actionCardFiling}
              >
                <View style={FILING}>
                  {filing.days === null ? null : <DaysLeftBlock {...filing.days} />}
                  {filing.days === null ? null : <WordSpace />}
                  <View style={WORDS}>
                    <Text role="label">{filing.head}</Text>
                    {filing.caution === null ? null : (
                      <>
                        <WordSpace />
                        <Text role="caption" tone="secondary">
                          {filing.caution}
                        </Text>
                      </>
                    )}
                  </View>
                  <Icon name="chevronRight" size="small" tone="secondary" />
                </View>
              </Pressable>
            </View>
          )}
        </View>
      </GroupCard>
    </View>
  );
}
