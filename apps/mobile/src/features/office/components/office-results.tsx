import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { Icon } from '@/ui/components/icon';
import { SectionHeader } from '@/ui/components/section-header';
import { Table } from '@/ui/components/table';
import { Text } from '@/ui/components/text';
import { space } from '@/ui/tokens';

import { useOfficeSheets } from './office-sheets';
import type { OfficeBlockProps } from './office-sheets';
import { presentResults } from './present-office-scores';

const NONE: ViewStyle = { paddingVertical: space.x3 };

/**
 * Block 8: the past results as a table, newest first, each row opening the footing of its
 * result; or the one sentence that says none is loaded yet.
 */
export function OfficeResults({ data, t, ctx }: OfficeBlockProps): JSX.Element {
  const page = useOfficeSheets();
  const table = presentResults(data.office, t, ctx, page, data.depth);
  return (
    <View>
      <SectionHeader label={t('office:section.results')} />
      {table === null ? (
        <View style={NONE}>
          <Text role="body">{t('office:results.none')}</Text>
        </View>
      ) : (
        <Table
          {...table}
          reflow={true}
          reflowIndicator={<Icon name="chevronRight" size="medium" tone="secondary" />}
        />
      )}
    </View>
  );
}
