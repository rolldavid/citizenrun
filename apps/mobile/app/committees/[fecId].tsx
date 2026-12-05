import { useLocalSearchParams } from 'expo-router';

import { CommitteeScreen, committeeFocus } from '@/features/funding';

export default function CommitteeRoute() {
  const params = useLocalSearchParams<{ fecId: string; fact?: string; platform?: string }>();
  return <CommitteeScreen fecId={params.fecId} focus={committeeFocus(params)} />;
}
