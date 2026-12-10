import { useLocalSearchParams } from 'expo-router';

import { MeasureScreen, measureFocus } from '@/features/record';
import { RecordCatalogs } from '@/lib/record-catalogs';

export default function MeasureRoute() {
  const params = useLocalSearchParams<{ slug: string; label?: string }>();
  return (
    <RecordCatalogs>
      <MeasureScreen slug={params.slug} focus={measureFocus(params)} />
    </RecordCatalogs>
  );
}
