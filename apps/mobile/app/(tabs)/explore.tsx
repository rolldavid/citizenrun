import { useLocalSearchParams } from 'expo-router';

import { ExploreScreen } from '@/features/explore';

export default function ExploreRoute() {
  const { view } = useLocalSearchParams<{ view?: string | string[] }>();
  return <ExploreScreen view={view === 'map' ? 'map' : null} />;
}
