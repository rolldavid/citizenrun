import type { CardContext } from '@citizenrun/cards';
import type { TFunction } from '@citizenrun/shared';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import type { OfficeReadyData } from '@/features/office/view-models/office.types';
import { ActionRow } from '@/ui/components/action-row';
import { DaysLeftBlock } from '@/ui/components/fact-tile';
import { GroupCard } from '@/ui/components/group-card';
import { Meter } from '@/ui/components/meter';
import { Text } from '@/ui/components/text';
import { space } from '@/ui/tokens';

import type { OfficePanel } from './office-panels';
import { OFFICE_TEST_IDS } from './office-test-ids';
import { presentActionCard, presentActions } from './present-office';

export type OfficeActionCardProps = {
  data: OfficeReadyData;
  t: TFunction;
  ctx: CardContext;
  /** Moves the page to the effort section with one of its panels open. */
  onOpenPanel: (panel: OfficePanel) => void;
};

const CARD: ViewStyle = { gap: space.x3 };
// The day count beside the line that names its date.
const FILING: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  gap: space.x3,
  paddingVertical: space.x1,
};
const WORDS: ViewStyle = { flex: 1, minWidth: 0 };
const METERS: ViewStyle = { gap: space.x2 };

/**
 * The action card of the wide layout, beside the page: the actions, the days left with the date
 * they are counted to, and the meters that are known, on one raised card. What nobody knows is not
 * drawn. A meter has no panel here: it moves the page to the effort section and opens it there.
 */
export function OfficeActionCard({
  data,
  t,
  ctx,
  onOpenPanel,
}: OfficeActionCardProps): JSX.Element {
  const { office } = data;
  const { filing, meters } = presentActionCard(office, t, ctx);
  return (
    <View testID={OFFICE_TEST_IDS.actionCard}>
      <GroupCard>
        <View style={CARD}>
          <ActionRow {...presentActions(office, data.actions, t)} layout="stacked" />
          {filing === null ? null : (
            // The count follows the clock: the wrapper is what a journey's screenshot masks.
            <View
              style={FILING}
              {...(filing.days === null ? {} : { testID: OFFICE_TEST_IDS.actionCardDaysLive })}
            >
              {filing.days === null ? null : <DaysLeftBlock {...filing.days} />}
              <View style={WORDS}>
                <Text role="label">{filing.head}</Text>
                {filing.caution === null ? null : (
                  <Text role="caption" tone="secondary">
                    {filing.caution}
                  </Text>
                )}
              </View>
            </View>
          )}
          {meters.length === 0 ? null : (
            <View style={METERS}>
              {meters.map(({ panel, meter }) => (
                <Meter
                  key={panel}
                  form="feed"
                  {...meter}
                  onPress={() => {
                    onOpenPanel(panel);
                  }}
                />
              ))}
            </View>
          )}
        </View>
      </GroupCard>
    </View>
  );
}
