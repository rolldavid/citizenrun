import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';

import { ExploreScreen, keepServerList } from '@/features/explore';

import { mapOfficeSlug } from '@/lib/navigation';

export default function ExploreRoute() {
  // Before the screen asks for its list.
  useState(keepServerList);
  const { view, office } = useLocalSearchParams<{
    view?: string | string[];
    office?: string | string[];
  }>();
  return <ExploreScreen office={mapOfficeSlug(office)} view={view === 'map' ? 'map' : null} />;
}
