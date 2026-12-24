import { useLocalSearchParams } from 'expo-router';

import { RecordActionsScreen, recordActionsParams } from '@/features/record';
import { loadRecordActionsPage } from '@/features/record/components/record-actions-page-loader';
import { RecordCatalogs } from '@/lib/record-catalogs';

export default function RecordActionsRoute() {
  const params = useLocalSearchParams<{ slug: string; issueId?: string }>();
  const { issueId } = recordActionsParams(params);
  return (
    <RecordCatalogs warm={loadRecordActionsPage}>
      <RecordActionsScreen slug={params.slug} issueId={issueId} />
    </RecordCatalogs>
  );
}
