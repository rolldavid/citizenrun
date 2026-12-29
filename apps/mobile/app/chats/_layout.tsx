import { Stack } from 'expo-router';

// Each module by its own name, not the feature's index, so the route carries no other screen (D-994).
import { useThreadCode } from '@/features/messages/components/use-thread-code';
import { MessagesLayout } from '@/features/messages/screens/messages-layout';
import { OverTabBar } from '@/features/system';

/** The bar of a phone stands under every page of Chats, the open conversation included. */
export default function ChatsRouteLayout() {
  useThreadCode();
  return (
    <OverTabBar>
      <MessagesLayout>
        <Stack screenOptions={{ headerShown: false }} />
      </MessagesLayout>
    </OverTabBar>
  );
}
