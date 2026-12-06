import { useLocalSearchParams } from 'expo-router';

import { PersonFundingScreen, cycleParam, personFundingFocus } from '@/features/funding';
import { RecordCatalogs } from '@/lib/record-catalogs';

export default function PersonFundingRoute() {
  const params = useLocalSearchParams<{
    slug: string;
    cycle?: string;
    row?: string;
    link?: string;
    none?: string;
  }>();
  return (
    <RecordCatalogs>
      <PersonFundingScreen
        slug={params.slug}
        focus={personFundingFocus(params)}
        cycle={cycleParam(params.cycle)}
      />
    </RecordCatalogs>
  );
}
