import { useLocalSearchParams } from 'expo-router';

import { RecordVotesScreen, recordVotesParams } from '@/features/record';
import { loadRecordVotesPage } from '@/features/record/components/record-votes-page-loader';
import { RecordCatalogs } from '@/lib/record-catalogs';

export default function RecordVotesRoute() {
  const params = useLocalSearchParams<{ slug: string; vote?: string }>();
  const { vote } = recordVotesParams(params);
  return (
    <RecordCatalogs warm={loadRecordVotesPage}>
      <RecordVotesScreen slug={params.slug} vote={vote} />
    </RecordCatalogs>
  );
}
