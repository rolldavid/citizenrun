import { useLocalSearchParams } from 'expo-router';

import { PersonScreen } from '@/features/profile/screens/person-screen';
import { PersonRecordScreen } from '@/features/record';
import { loadPersonRecordPage } from '@/features/record/components/person-record-page-loader';
import { RecordCatalogs } from '@/lib/record-catalogs';

/** The person's page, open at the votes; the record alone where the page cannot hold it. */
export default function PersonRecordRoute() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  return (
    <PersonScreen
      slug={slug}
      address={{
        section: 'record',
        alone: (
          <RecordCatalogs warm={loadPersonRecordPage}>
            <PersonRecordScreen slug={slug} />
          </RecordCatalogs>
        ),
      }}
    />
  );
}
