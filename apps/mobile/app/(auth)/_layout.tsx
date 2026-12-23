import { Stack } from 'expo-router';

import { AuthHalves } from '@/features/auth';

/**
 * The sign-in group: a stack with no native header, and no gesture back from onboarding to sign-in.
 * The left half of a wide window stands outside the stack, so it stays while the steps change.
 */
export default function AuthLayout() {
  return (
    <AuthHalves>
      <Stack screenOptions={{ headerShown: false }}>
        <Stack.Screen name="onboarding" options={{ gestureEnabled: false }} />
      </Stack>
    </AuthHalves>
  );
}
