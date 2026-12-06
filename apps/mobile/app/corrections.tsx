import { CorrectionsScreen } from '@/features/method';
import { RecordCatalogs } from '@/lib/record-catalogs';

export default function CorrectionsRoute() {
  return (
    <RecordCatalogs>
      <CorrectionsScreen />
    </RecordCatalogs>
  );
}
