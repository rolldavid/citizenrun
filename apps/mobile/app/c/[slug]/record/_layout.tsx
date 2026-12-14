import { Stack } from 'expo-router';

// A deep link to one topic's votes opens with the person's record under it.
export const unstable_settings = { initialRouteName: 'index' };

export default function PersonRecordLayout() {
  return (
    <Stack screenOptions={{ headerShown: false }}>
      <Stack.Screen name="index" />
    </Stack>
  );
}
