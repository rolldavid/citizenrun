import { useLocalSearchParams } from 'expo-router';

import { RunPlanScreen } from '@/features/run';

export default function RunPlanRoute() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  return <RunPlanScreen slug={slug} />;
}
