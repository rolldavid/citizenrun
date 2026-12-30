import type { TFunction } from '@citizenrun/shared';
import { Fragment } from 'react';
import type { JSX, ReactElement } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { BarGround } from '@/ui/components/action-row';
import { GroupCard } from '@/ui/components/group-card';
import { Text } from '@/ui/components/text';
import { space } from '@/ui/tokens';

import { PERSON_TEST_IDS } from './person-test-ids';

export type PersonMainProps = {
  /** Follow and Discuss, or the owner's own; at least one. */
  actions: readonly ReactElement[];
  /** Discuss is among them: a line under them says what it is. */
  discusses: boolean;
  t: TFunction;
};

const PAIR: ViewStyle = { flexDirection: 'row', gap: space.x2, width: '100%' };
// The two are equally wide, and one alone has the whole width.
const HALF: ViewStyle = { flex: 1, minWidth: 0 };
const STACK: ViewStyle = { flex: 1, gap: space.x1 };
const CARD_STACK: ViewStyle = { gap: space.x3 };

function Pair({ actions }: Pick<PersonMainProps, 'actions'>): JSX.Element {
  return (
    <View style={PAIR}>
      {actions.map((action, index) => (
        <View key={action.key ?? index} style={HALF}>
          <Fragment>{action}</Fragment>
        </View>
      ))}
    </View>
  );
}

/** The bar under a person's page on a phone and a tablet: the main two, and one short line under them. */
export function PersonActionBar({
  actions,
  discusses,
  sideRoom,
  t,
}: PersonMainProps & { sideRoom: number }): JSX.Element {
  return (
    <BarGround sideRoom={sideRoom} testID={PERSON_TEST_IDS.actionBar}>
      <View style={STACK}>
        <Pair actions={actions} />
        {discusses ? (
          <Text role="meta" tone="secondary" align="center" testID={PERSON_TEST_IDS.discussNote}>
            {t('profile:person.discussShort')}
          </Text>
        ) : null}
      </View>
    </BarGround>
  );
}

/** The same on a card beside the page when the window is wide, with room for the whole notice. */
export function PersonActionCard({ actions, discusses, t }: PersonMainProps): JSX.Element {
  return (
    <View testID={PERSON_TEST_IDS.actionCard}>
      <GroupCard>
        <View style={CARD_STACK}>
          <Pair actions={actions} />
          {discusses ? (
            <Text role="caption" tone="secondary" testID={PERSON_TEST_IDS.discussNote}>
              {t('profile:person.discussFull')}
            </Text>
          ) : null}
        </View>
      </GroupCard>
    </View>
  );
}
