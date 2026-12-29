import type { TFunction } from '@citizenrun/shared';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import type { PersonReadyData } from '@/features/profile/view-models/person.types';
import { WordSpace } from '@/ui/components/fact-row';
import { ListRow, RowNameContext } from '@/ui/components/list-row';
import { RowIcon } from '@/ui/components/row-icon';
import { SectionHeader } from '@/ui/components/section-header';
import { Text } from '@/ui/components/text';
import { space } from '@/ui/tokens';

import { CandidacyTimeline } from './candidacy-timeline';
import { PERSON_TEST_IDS } from './person-test-ids';
import { PersonWhere } from './person-where';
import { presentSeat } from './present-person';
import type { PresentCtx } from './present-person';

const SECTION: ViewStyle = { paddingTop: space.x6 };
// The offices held, each a row card.
const ROWS: ViewStyle = { gap: space.x2 };

export type PersonFilingsProps = {
  data: PersonReadyData;
  /** The column beside the tabs shows where the office is. */
  placeBeside: boolean;
  t: TFunction;
  ctx: PresentCtx;
};

/**
 * The races a person was in and the offices they held, each with its place and its term as far as it
 * is known, then where the office the page is about is. What is not known has no words and no room.
 */
export function PersonFilings({ data, placeBeside, t, ctx }: PersonFilingsProps): JSX.Element {
  const { seats } = data;
  return (
    <View>
      <CandidacyTimeline data={data} t={t} ctx={ctx} />
      {seats.length === 0 ? null : (
        <View style={SECTION}>
          <SectionHeader label={t('profile:person.seats')} />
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
        </View>
      )}
      {data.where === null || placeBeside ? null : (
        <View style={SECTION}>
          <SectionHeader label={t('office:section.whereOffice')} />
          <PersonWhere where={data.where} t={t} />
        </View>
      )}
    </View>
  );
}
