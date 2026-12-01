import { Stack } from 'expo-router';

import { runPlanScreenOptions } from '@/features/run';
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
