import { Stack } from 'expo-router';

// Opening an office only needs the presentation options for its nested Run route.
import { runPlanScreenOptions } from '@/features/run/data/run-plan-presentation';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';

// A deep link to a page under the office opens with the office page under it.
export const unstable_settings = { initialRouteName: 'index' };

export default function OfficeLayout() {
  const { breakpoint } = useBreakpoint();
  return (
    <Stack screenOptions={{ headerShown: false }}>
      <Stack.Screen name="index" />
      <Stack.Screen name="run" options={runPlanScreenOptions(breakpoint)} />
    </Stack>
  );
}
