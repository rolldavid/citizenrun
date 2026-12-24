import { useLocalSearchParams } from 'expo-router';

import { CommitteeScreen, committeeFocus } from '@/features/funding';
import { loadCommitteePage } from '@/features/funding/components/committee-page-loader';
import { RecordCatalogs } from '@/lib/record-catalogs';

export default function CommitteeRoute() {
  const params = useLocalSearchParams<{
    fecId: string;
    fact?: string;
    platform?: string;
    topic?: string;
  }>();
  return (
    <RecordCatalogs warm={loadCommitteePage}>
      <CommitteeScreen fecId={params.fecId} focus={committeeFocus(params)} />
    </RecordCatalogs>
  );
}
