import { useLocalSearchParams } from 'expo-router';

import { PersonFundingScreen, cycleParam, personFundingFocus } from '@/features/funding';

export default function PersonFundingRoute() {
  const params = useLocalSearchParams<{
    slug: string;
    cycle?: string;
    row?: string;
    link?: string;
    none?: string;
  }>();
  return (
    <PersonFundingScreen
      slug={params.slug}
      focus={personFundingFocus(params)}
      cycle={cycleParam(params.cycle)}
    />
  );
}
