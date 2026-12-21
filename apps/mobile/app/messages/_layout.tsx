import { Stack } from 'expo-router';

// The screen's own module, not the feature's index, so the route carries no other screen (D-994).
import { MessagesLayout } from '@/features/messages/screens/messages-layout';

export default function MessagesRouteLayout() {
  return (
    <MessagesLayout>
      <Stack screenOptions={{ headerShown: false }} />
    </MessagesLayout>
  );
}
