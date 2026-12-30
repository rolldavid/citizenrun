import type { OfficeDetail } from '@citizenrun/shared';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { Table } from '@/ui/components/table';
import { Text } from '@/ui/components/text';
import { space } from '@/ui/tokens';

import type { OfficeBlockProps } from './office-block';
import { OFFICE_TEST_IDS } from './office-test-ids';
import { amountWithPeriod } from '@citizenrun/shared/pages/office-parts';

type PayYear = OfficeDetail['payYears'][number];

const YEAR: ViewStyle = { paddingVertical: space.x2 };

/**
 * The pay of the office in each year a source states, newest first as sent. Every amount says what
 * it is paid for, a year or a meeting: a year stated both ways has two rows, and nothing joins them.
 */
export function OfficePayYears({
  years,
  t,
  ctx,
}: {
  years: readonly PayYear[];
  t: OfficeBlockProps['t'];
  ctx: OfficeBlockProps['ctx'];
}): JSX.Element {
  return (
    <Table
      caption={t('office:pay.years.title')}
      columns={[
        { id: 'year', header: t('office:pay.years.year') },
        { id: 'pay', header: t('office:pay.label'), numeric: true },
      ]}
      rows={years.map((row) => ({
        id: `${String(row.year)}-${row.period}`,
        cells: {
          year: (
            <View style={YEAR}>
              <Text role="body" selectable={true}>
                {String(row.year)}
              </Text>
            </View>
          ),
          pay: { text: amountWithPeriod(row.amountCents, row.period, t, ctx), about: false },
        },
      }))}
      testID={`${OFFICE_TEST_IDS.payYears}-table`}
    />
  );
}
