import { useLocalSearchParams } from 'expo-router';

import { PersonRecordScreen } from '@/features/record';
import { loadPersonRecordPage } from '@/features/record/components/person-record-page-loader';
import { RecordCatalogs } from '@/lib/record-catalogs';

export default function PersonRecordRoute() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  return (
    <RecordCatalogs warm={loadPersonRecordPage}>
      <PersonRecordScreen slug={slug} />
    </RecordCatalogs>
  );
}
