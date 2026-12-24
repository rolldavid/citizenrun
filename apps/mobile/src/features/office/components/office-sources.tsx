import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { Button } from '@/ui/components/button';
import { ConfidenceBadge } from '@/ui/components/confidence-badge';
import { SectionHeader } from '@/ui/components/section-header';
import { space } from '@/ui/tokens';

import { useOfficeSheets } from './office-sheets';
import type { OfficeBlockProps } from './office-sheets';
import { OFFICE_TEST_IDS } from './office-test-ids';
import { markStandsWithMissing, presentPageSources, presentRecordMark } from './present-office';

const ACTIONS: ViewStyle = { flexDirection: 'row', flexWrap: 'wrap', gap: space.x3 };

/**
 * Block 14: how complete the record is, at the right of the head when the office carries the
 * label; one way into the complete source list; and for a signed-in person the way to report a
 * mistake. A report is a write, so its button waits for a connection.
 */
export function OfficeSources({
  data,
  t,
  ctx,
  stale,
}: OfficeBlockProps & { stale: boolean }): JSX.Element {
  const page = useOfficeSheets();
  const sources = presentPageSources(data.office, t, ctx);
  const title = t('office:sources.title');
  const mark = markStandsWithMissing(data) ? null : presentRecordMark(data.office);
  return (
    <View>
      <SectionHeader
        label={t('office:section.sources')}
        trailing={
          mark === null ? null : (
            <View testID={OFFICE_TEST_IDS.recordMark}>
              <ConfidenceBadge {...mark} />
            </View>
          )
        }
      />
      <View style={ACTIONS}>
        {sources.length === 0 ? null : (
          <Button
            variant="secondary"
            icon="layers"
            label={t('office:sources.view', { count: sources.length })}
            onPress={() => {
              page.openSources(title, sources);
            }}
            testID={`${OFFICE_TEST_IDS.sourcesOpen}-1`}
          />
        )}
        {data.fieldReport === null ? null : (
          <Button
            variant="secondary"
            label={stale ? t('common:states.offlineAction') : t('office:report.open')}
            disabled={stale}
            onPress={page.openReport}
            testID={OFFICE_TEST_IDS.reportOpen}
          />
        )}
      </View>
    </View>
  );
}
