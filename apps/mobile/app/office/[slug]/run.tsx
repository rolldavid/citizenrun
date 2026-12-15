import { useLocalSearchParams } from 'expo-router';

import { RunPlanScreen } from '@/features/run/screens/run-plan-screen';

export default function RunPlanRoute() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  return <RunPlanScreen slug={slug} />;
}
