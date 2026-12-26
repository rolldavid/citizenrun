import type { JSX } from 'react';
import { View } from 'react-native';

import { Icon } from '@/ui/components/icon';
import { SectionHeader } from '@/ui/components/section-header';
import { Table } from '@/ui/components/table';
import { Text } from '@/ui/components/text';

import { UNDER } from './office-facts';
import { useOfficeSheets } from './office-sheets';
import type { OfficeBlockProps } from './office-sheets';
import { OFFICE_TEST_IDS } from './office-test-ids';
import { presentResults, presentTurnoutNotKnown } from './present-office-scores';
import { useOfficeFrame } from './use-office-frame';

/**
 * Block 8: the past results as a table, newest first, each row opening the footing of its
 * result. An office with none on record has no such block.
 */
export function OfficeResults({ data, t, ctx }: OfficeBlockProps): JSX.Element | null {
  const page = useOfficeSheets();
  const { columnsWidth } = useOfficeFrame();
  const table = presentResults(data.office, t, ctx, page, data.depth);
  if (table === null) {
    return null;
  }
  const turnoutNotKnown = presentTurnoutNotKnown(data.office, t, ctx, data.depth);
  return (
    <View>
      <SectionHeader label={t('office:section.results')} />
      <Table
        {...table}
        reflow={true}
        expectedWidth={columnsWidth}
        reflowIndicator={<Icon name="chevronRight" size="medium" tone="secondary" />}
      />
      {turnoutNotKnown === null ? null : (
        <View style={UNDER}>
          <Text role="caption" tone="secondary" testID={OFFICE_TEST_IDS.turnoutNotKnown}>
            {turnoutNotKnown}
          </Text>
        </View>
      )}
    </View>
  );
}
