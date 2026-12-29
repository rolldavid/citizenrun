import {
  formatNumber,
  holdersNotKnownText,
  saysSeatsNotKnown,
  sentOrNull,
} from '@citizenrun/shared';
import { Fragment } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { ListRow } from '@/ui/components/list-row';
import { PersonRow } from '@/ui/components/person-row';
import { SectionHeader } from '@/ui/components/section-header';
import { Text } from '@/ui/components/text';
import { space } from '@/ui/tokens';

import { FoldControl, useFold } from './fold';
import type { OfficeBlockProps } from './office-block';
import { ROWS } from './office-facts';
import { OFFICE_TEST_IDS } from './office-test-ids';
import { presentHolders } from './present-office';
import { presentIncoming } from './present-office-incoming';
import { standsAlone } from './present-office-now';
import { presentUnnamedSeats } from './present-unnamed-seats';

const NOTE: ViewStyle = { marginTop: space.x3 };
/** The holders a long list opens with. */
const FIRST_HOLDERS = 4;
// A caption under a holder's row starts where the row's words start being read: at the row's edge.
const UNDER_ROW: ViewStyle = { paddingHorizontal: space.rowPadding };
const REST: ViewStyle = { ...ROWS, marginTop: space.x2 };

/** Whether the page has more to say of who holds the office than what stands at its top. */
export function hasHolders(data: OfficeBlockProps['data'], t: OfficeBlockProps['t']): boolean {
  const { office, officeholders } = data;
  if (standsAlone(data)) {
    return false;
  }
  return (
    officeholders.length > 0 ||
    sentOrNull(office.incomingWinners) !== null ||
    // The one seat of an office says at the top why it has no name.
    (office.seats > 1 && presentUnnamedSeats(office, t, { locale: 'en' }).length > 0)
  );
}

/**
 * Who holds the office, where more than one person does or a seat has no name: every person the same
 * row, which leads to their page, with the party in words, what they do inside the body (D-1166) and
 * the year they took the seat. Then the seats without a name with the reason, whoever was elected and
 * does not hold the office yet (D-1134), and in one line how many holders are not listed. Once the
 * government has ended the block says who held it last (D-1111). A person's votes and money are on
 * their own page.
 */
export function OfficeHolders({ data, t, ctx }: OfficeBlockProps): JSX.Element {
  const { office } = data;
  const holders = presentHolders(office, data.officeholders, t, ctx, data.depth, data.roles);
  const unnamed = office.seats > 1 ? presentUnnamedSeats(office, t, ctx) : [];
  const incoming = presentIncoming(office, t, ctx);
  const fold = useFold(holders.length, FIRST_HOLDERS);
  // The list is not the whole board: said once under it, so nobody takes it for that.
  const more =
    holders.length === 0 || sentOrNull(office.endedOn) !== null
      ? null
      : holdersNotKnownText(office, sentOrNull(office.holdersNotKnown) ?? 0, t);
  const under = holders.length === 0 ? ROWS : REST;
  return (
    <View>
      <SectionHeader
        label={
          sentOrNull(office.endedOn) === null
            ? t('office:section.holders')
            : t('office:section.holdersLast')
        }
      />
      {holders.length === 0 ? null : (
        <View style={ROWS}>
          {holders.slice(0, fold.shown).map(({ person, retention, leaving }) => (
            <Fragment key={person.testID}>
              <PersonRow {...person} />
              {[retention, leaving].map((line) =>
                line === null ? null : (
                  <View key={line} style={UNDER_ROW}>
                    <Text role="caption" tone="secondary">
                      {line}
                    </Text>
                  </View>
                ),
              )}
            </Fragment>
          ))}
        </View>
      )}
      <FoldControl
        fold={fold}
        total={formatNumber(holders.length, ctx.locale)}
        t={t}
        testID={OFFICE_TEST_IDS.holdersShowAll}
      />
      {unnamed.length + incoming.length === 0 ? null : (
        <View style={under}>
          {unnamed.map(({ seats, reason, testID }) => (
            <ListRow key={testID} form="floating" title={reason} subtitle={seats} testID={testID} />
          ))}
          {incoming.map((row) => (
            <PersonRow key={row.testID} {...row} />
          ))}
        </View>
      )}
      {more === null ? null : (
        <View style={NOTE}>
          <Text role="caption" tone="secondary" testID={OFFICE_TEST_IDS.holdersNotKnown}>
            {more}
          </Text>
        </View>
      )}
    </View>
  );
}
