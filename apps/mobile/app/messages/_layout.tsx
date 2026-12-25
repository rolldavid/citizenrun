import { Stack } from 'expo-router';

// Each module by its own name, not the feature's index, so the route carries no other screen (D-994).
import { useThreadCode } from '@/features/messages/components/use-thread-code';
import { MessagesLayout } from '@/features/messages/screens/messages-layout';

export default function MessagesRouteLayout() {
  useThreadCode();
  return (
    <MessagesLayout>
      <Stack screenOptions={{ headerShown: false }} />
    </MessagesLayout>
  );
}
