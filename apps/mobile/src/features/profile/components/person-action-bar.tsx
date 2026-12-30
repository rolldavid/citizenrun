import { Fragment } from 'react';
import type { JSX, ReactElement } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { BarGround } from '@/ui/components/action-row';
import { GroupCard } from '@/ui/components/group-card';
import { space } from '@/ui/tokens';

import { PERSON_TEST_IDS } from './person-test-ids';

export type PersonMainProps = {
  /** Follow and Discuss, or the owner's own; at least one. */
  actions: readonly ReactElement[];
};

const PAIR: ViewStyle = { flexDirection: 'row', gap: space.x2, width: '100%' };
// The two are equally wide, and one alone has the whole width.
const HALF: ViewStyle = { flex: 1, minWidth: 0 };
const FILL: ViewStyle = { flex: 1 };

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

/** The bar under a person's page on a phone and a tablet: the main two. */
export function PersonActionBar({
  actions,
  sideRoom,
}: PersonMainProps & { sideRoom: number }): JSX.Element {
  return (
    <BarGround sideRoom={sideRoom} testID={PERSON_TEST_IDS.actionBar}>
      <View style={FILL}>
        <Pair actions={actions} />
      </View>
    </BarGround>
  );
}

/** The same on a card beside the page when the window is wide. */
export function PersonActionCard({ actions }: PersonMainProps): JSX.Element {
  return (
    <View testID={PERSON_TEST_IDS.actionCard}>
      <GroupCard>
        <Pair actions={actions} />
      </GroupCard>
    </View>
  );
}
