import { useLocalSearchParams } from 'expo-router';

import { HomeScreen, LandingScreen, useShowLanding } from '@/features/feed';

export default function HomeRoute() {
  const { next } = useLocalSearchParams<{ next?: string | string[] }>();
  const nextValue = (Array.isArray(next) ? next[0] : next) ?? null;
  const showLanding = useShowLanding();
  return showLanding ? <LandingScreen next={nextValue} /> : <HomeScreen />;
}
