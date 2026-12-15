import { useLocalSearchParams } from 'expo-router';

import { ExploreScreen } from '@/features/explore';

import { mapOfficeSlug } from '@/lib/navigation';

export default function ExploreRoute() {
  const { view, office } = useLocalSearchParams<{
    view?: string | string[];
    office?: string | string[];
  }>();
  return <ExploreScreen office={mapOfficeSlug(office)} view={view === 'map' ? 'map' : null} />;
}
