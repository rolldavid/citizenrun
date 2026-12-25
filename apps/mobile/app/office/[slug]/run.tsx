import { useLocalSearchParams } from 'expo-router';

import { useRunPlanSheet } from '@/features/run/components/use-run-plan-sheet';
import { RunPlanScreen } from '@/features/run/screens/run-plan-screen';

export default function RunPlanRoute() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  useRunPlanSheet(slug);
  return <RunPlanScreen slug={slug} />;
}
