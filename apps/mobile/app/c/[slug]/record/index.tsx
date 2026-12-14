import { useLocalSearchParams } from 'expo-router';

import { PersonRecordScreen } from '@/features/record';
import { RecordCatalogs } from '@/lib/record-catalogs';

export default function PersonRecordRoute() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  return (
    <RecordCatalogs>
      <PersonRecordScreen slug={slug} />
    </RecordCatalogs>
  );
}
