import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { useShareOffer } from '@/lib/shares-open';
import { Icon } from '@/ui/components/icon';
import { SectionHeader } from '@/ui/components/section-header';
import { Table } from '@/ui/components/table';
import { Text } from '@/ui/components/text';
import { z } from '@/ui/tokens';

import { UNDER } from './office-facts';
import { useOfficeSheets } from './office-sheets';
import type { OfficeBlockProps } from './office-sheets';
import { OFFICE_TEST_IDS } from './office-test-ids';
import { presentResults, presentTurnoutNotKnown, resultName } from './present-office-scores';
import { canShareResult, ResultShare } from './result-share';
import { useOfficeFrame } from './use-office-frame';

// The share icon of the head reaches down to the table's card: its fill, its focus ring and its tooltip
// are drawn over it.
const HEAD: ViewStyle = { zIndex: z.popover };

/**
 * Block 8: the past results as a table, newest first, each row opening the footing of its
 * result. An office with none on record has no such block.
 */
export function OfficeResults({ data, t, ctx }: OfficeBlockProps): JSX.Element | null {
  const page = useOfficeSheets();
  const { columnsWidth } = useOfficeFrame();
  const sharesOpen = useShareOffer();
  const { office } = data;
  const table = presentResults(
    office,
    t,
    ctx,
    page,
    data.depth,
    sharesOpen
      ? (result, onStands) =>
          canShareResult(office, result) ? (
            <ResultShare
              office={office}
              result={result}
              name={resultName(result, t, ctx)}
              place="footing"
              onStands={onStands}
            />
          ) : undefined
      : undefined,
  );
  if (table === null) {
    return null;
  }
  // The section's one icon shares its newest result; any other is shared from its own footing.
  const newest = sharesOpen
    ? office.results.find((each) => canShareResult(office, each))
    : undefined;
  const turnoutNotKnown = presentTurnoutNotKnown(office, t, ctx, data.depth);
  return (
    <View>
      <View style={HEAD}>
        <SectionHeader
          label={t('office:section.results')}
          trailing={
            newest === undefined ? null : (
              <ResultShare
                office={office}
                result={newest}
                name={resultName(newest, t, ctx)}
                place="section"
              />
            )
          }
        />
      </View>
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
