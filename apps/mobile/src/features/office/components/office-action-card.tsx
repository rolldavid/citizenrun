import type { CardContext } from '@citizenrun/cards';
import type { TFunction } from '@citizenrun/shared';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import type { OfficeReadyData } from '@/features/office/view-models/office.types';
import { ActionRow } from '@/ui/components/action-row';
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

const CARD: ViewStyle = { gap: space.x4 };
// The day count stands on the baseline of the line that names its date.
const DAYS: ViewStyle = { flexDirection: 'row', alignItems: 'baseline', gap: space.x3 };
const LINE: ViewStyle = { flex: 1 };
const METERS: ViewStyle = { gap: space.x3 };

/**
 * The action card of the wide layout, in the right column: the actions stacked, the days left
 * beside the date they are counted to, and the two meters, on one raised card. A meter has no
 * panel here: it moves the page to the effort section and opens its panel there.
 */
export function OfficeActionCard({
  data,
  t,
  ctx,
  onOpenPanel,
}: OfficeActionCardProps): JSX.Element {
  const { office } = data;
  const card = presentActionCard(office, t, ctx);
  return (
    <View testID={OFFICE_TEST_IDS.actionCard}>
      <GroupCard>
        <View style={CARD}>
          <ActionRow {...presentActions(office, data.actions, t)} layout="stacked" />
          {card.days === null ? (
            <Text role="caption">{card.closingLine}</Text>
          ) : (
            // The count follows the clock: the wrapper is what a journey's screenshot masks.
            <View style={DAYS} testID={OFFICE_TEST_IDS.actionCardDaysLive}>
              <Text role="numeralTitle" accessibilityLabel={card.days.label}>
                {card.days.figure}
              </Text>
              <View style={LINE}>
                <Text role="caption">{card.closingLine}</Text>
              </View>
            </View>
          )}
          <View style={METERS}>
            <Meter
              form="page"
              {...card.ease}
              onPress={() => {
                onOpenPanel('ease');
              }}
            />
            <Meter
              form="page"
              {...card.impact}
              onPress={() => {
                onOpenPanel('impact');
              }}
            />
          </View>
        </View>
      </GroupCard>
    </View>
  );
}
