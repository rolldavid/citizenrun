import { useLocalSearchParams } from 'expo-router';
import { useEffect } from 'react';

import { RunPlanScreen } from '@/features/run/screens/run-plan-screen';
import { holdRunPlanSheet } from '@/lib/navigation';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';

export default function RunPlanRoute() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  // The office layout presents the plan as a sheet at compact and as a page from there up.
  const isSheet = useBreakpoint().breakpoint === 'compact';
  useEffect(() => (isSheet ? holdRunPlanSheet(`/office/${slug}`) : undefined), [isSheet, slug]);
  return <RunPlanScreen slug={slug} />;
}
