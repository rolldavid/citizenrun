import { useLocalSearchParams } from 'expo-router';

import { FixtureScreen } from '@/features/dev/on-demand';

export default function FixtureRoute() {
  const { screen, fixture, textScale, shares } = useLocalSearchParams<{
    screen: string;
    fixture: string;
    textScale?: string;
    shares?: string;
  }>();
  return <FixtureScreen screen={screen} fixture={fixture} textScale={textScale} shares={shares} />;
}
