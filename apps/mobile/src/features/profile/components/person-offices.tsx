import type { TFunction } from '@citizenrun/shared';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import type { PersonReadyData } from '@/features/profile/view-models/person.types';
import { ListRow, RowNameContext } from '@/ui/components/list-row';
import { RowIcon } from '@/ui/components/row-icon';
import { Text } from '@/ui/components/text';
import { WordSpace } from '@/ui/components/word-space';
import { space } from '@/ui/tokens';

import { PERSON_TEST_IDS } from './person-test-ids';
import { presentSeat } from './present-person';
import type { PresentCtx } from './present-person';

// The offices held, each a row card.
const ROWS: ViewStyle = { gap: space.x2 };

/**
 * The offices a person holds and held, each with its place and its term as far as it is known. What
 * is not known has no words and no room.
 */
export function PersonOffices({
  data: { seats },
  t,
  ctx,
}: {
  data: PersonReadyData;
  t: TFunction;
  ctx: PresentCtx;
}): JSX.Element {
  return (
    <View style={ROWS}>
      {seats.map((item, index) => {
        const { subtitle, ...row } = presentSeat(item, t, ctx);
        return (
          // A person may have held one office twice, so the place in the list is in the key.
          <RowNameContext.Provider
            key={`${item.seat.office.id}-${String(index)}`}
            value={`${row.title}. ${subtitle}`}
          >
            <ListRow
              {...row}
              // The place and the term are longer than a line on a phone: they wrap, uncut.
              subtitle={
                <>
                  <WordSpace />
                  <Text role="caption" tone="secondary">
                    {subtitle}
                  </Text>
                </>
              }
              leading={<RowIcon name={item.seat.current ? 'pin' : 'clock'} />}
              form="floating"
              testID={`${PERSON_TEST_IDS.seat}-${item.seat.office.slug}`}
            />
          </RowNameContext.Provider>
        );
      })}
    </View>
  );
}
