import { HowWeCountScreen } from '@/features/method';
import { loadMethodPage } from '@/features/method/components/method-page-loader';
import { RecordCatalogs } from '@/lib/record-catalogs';

export default function HowWeCountRoute() {
  return (
    <RecordCatalogs warm={loadMethodPage}>
      <HowWeCountScreen />
    </RecordCatalogs>
  );
}
