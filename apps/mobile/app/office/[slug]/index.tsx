import { officeSectionOf } from '@citizenrun/shared';
import { useLocalSearchParams } from 'expo-router';

// Its own module: the feature's index carries what the menu reads as well.
import { discussSlot } from '@/features/messages/components/discuss-entry';
// Keep development fixtures outside the public office route.
import { OfficeScreen } from '@/features/office/screens/office-screen';
import { searchParamOf } from '@/lib/navigation';

export default function OfficeRoute() {
  const { slug, section } = useLocalSearchParams<{
    slug: string;
    section?: string | string[];
  }>();
  return (
    <OfficeScreen
      slug={slug}
      section={officeSectionOf(searchParamOf(section))}
      discuss={discussSlot}
    />
  );
}
