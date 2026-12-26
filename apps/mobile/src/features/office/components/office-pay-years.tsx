import type { OfficeDetail } from '@citizenrun/shared';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { WordSpace } from '@/ui/components/fact-row';
import { SourceLine } from '@/ui/components/source-line';
import { Table } from '@/ui/components/table';
import { Text } from '@/ui/components/text';
import { sourceLine } from '@/ui/present/present-sources';
import { space } from '@/ui/tokens';

import type { OfficeBlockProps } from './office-sheets';
import { OFFICE_TEST_IDS } from './office-test-ids';
import { amountWithPeriod } from './present-office';

type PayYear = NonNullable<OfficeDetail['payYears']>[number];

const BLOCK: ViewStyle = { gap: space.x4 };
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
  const sources = new Map<string, PayYear>();
  for (const row of years) {
    if (row.sourceUrl !== null && !sources.has(row.sourceUrl)) sources.set(row.sourceUrl, row);
  }
  return (
    <View style={BLOCK}>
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
                <WordSpace />
                <Text role="caption" tone="secondary">
                  {t(`office:pay.years.${row.basis}`)}
                </Text>
              </View>
            ),
            pay: { text: amountWithPeriod(row.amountCents, row.period, t, ctx), about: false },
          },
        }))}
        testID={`${OFFICE_TEST_IDS.payYears}-table`}
      />
      <View>
        {[...sources].map(([url, row], at) => (
          <SourceLine
            key={url}
            text={sourceLine(
              { sourceUrl: url, checkedAt: row.checkedAt, ruleCitation: null },
              t,
              ctx,
            )}
            url={url}
            testID={`${OFFICE_TEST_IDS.payYears}-source-${String(at)}`}
          />
        ))}
      </View>
    </View>
  );
}
