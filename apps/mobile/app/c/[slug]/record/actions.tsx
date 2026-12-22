import { useLocalSearchParams } from 'expo-router';

import { RecordActionsScreen, recordActionsParams } from '@/features/record';
import { RecordCatalogs } from '@/lib/record-catalogs';

export default function RecordActionsRoute() {
  const params = useLocalSearchParams<{ slug: string; issueId?: string }>();
  const { issueId } = recordActionsParams(params);
  return (
    <RecordCatalogs>
      <RecordActionsScreen slug={params.slug} issueId={issueId} />
    </RecordCatalogs>
  );
}
