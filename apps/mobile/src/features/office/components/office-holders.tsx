import { Fragment } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { PersonRow } from '@/ui/components/person-row';
import { SectionHeader } from '@/ui/components/section-header';
import { SourceLink } from '@/ui/components/source-link';
import { Text } from '@/ui/components/text';
import { space } from '@/ui/tokens';

import { FactGrid, ROWS } from './office-facts';
import { OfficeFundingPointer } from './office-funding-pointer';
import { OfficeRecordPointer } from './office-record-pointer';
import { useOfficeSheets } from './office-sheets';
import type { OfficeBlockProps } from './office-sheets';
import { OFFICE_TEST_IDS } from './office-test-ids';
import { presentHolders } from './present-office';
import type { Fact } from './present-office';
import { presentCash } from './present-office-scores';

const NONE: ViewStyle = { paddingVertical: space.x3 };
const ENTRENCHED: ViewStyle = { marginTop: space.x2 };

/**
 * Block 10: who holds the office now, every person the same row card. Under a holder with campaign
 * cash on record, the cash and the day it was reported, which opens the report; under a holder
 * with a funding line, that line, the same words for each. Under them all, the one line that says
 * nobody has run against the holder in years, when that is so.
 */
export function OfficeHolders({ data, t, ctx }: OfficeBlockProps): JSX.Element {
  const page = useOfficeSheets();
  const holders = presentHolders(data.office, data.officeholders, t, ctx, page);
  // In the order of the rows: a holder's cash, or null for a holder with none on record.
  const cash = data.officeholders.map(({ holder }): Fact | null => {
    const value = presentCash(holder, t, ctx);
    if (value === null) {
      return null;
    }
    const { cashSourceUrl } = holder;
    return {
      key: 'cashOnHandCents',
      label: t('office:holder.cash'),
      value,
      testID: `${OFFICE_TEST_IDS.field}-cashOnHandCents`,
      ...(cashSourceUrl === null
        ? {}
        : {
            onPress: () => {
              data.onOpenSource(cashSourceUrl);
            },
          }),
    };
  });
  return (
    <View>
      <SectionHeader label={t('office:section.holders')} />
      {holders.none === null ? (
        <View style={ROWS}>
          {holders.rows.map(({ person: row, term }, index) => {
            const reported = cash[index] ?? null;
            const holder = data.officeholders[index]?.holder;
            return (
              <Fragment key={row.testID}>
                <PersonRow {...row} />
                {term === null ? null : <SourceLink {...term} />}
                <OfficeRecordPointer item={holder} slug={holder?.person.slug} t={t} />
                <OfficeFundingPointer item={holder} slug={holder?.person.slug} t={t} />
                {reported === null ? null : <FactGrid rows={[reported]} />}
              </Fragment>
            );
          })}
        </View>
      ) : (
        <View style={NONE}>
          <Text role="body">{holders.none}</Text>
        </View>
      )}
      {data.office.entrenched === true ? (
        <View style={ENTRENCHED}>
          <Text role="caption" tone="secondary" testID={OFFICE_TEST_IDS.holderEntrenched}>
            {t('office:holder.entrenched')}
          </Text>
        </View>
      ) : null}
    </View>
  );
}
