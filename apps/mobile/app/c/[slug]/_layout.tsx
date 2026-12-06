import { Stack } from 'expo-router';

// A deep link to a page under the person opens with the person's page under it.
export const unstable_settings = { initialRouteName: 'index' };

export default function PersonLayout() {
  return (
    <Stack screenOptions={{ headerShown: false }}>
      <Stack.Screen name="index" />
    </Stack>
  );
}
