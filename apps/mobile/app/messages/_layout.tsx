import { Stack } from 'expo-router';
import { ctx as routeContext } from 'expo-router/_ctx';
import { useEffect } from 'react';

// Each module by its own name, not the feature's index, so the route carries no other screen (D-994).
import { loadThreadReady } from '@/features/messages/components/thread-ready-loader';
import { MessagesLayout } from '@/features/messages/screens/messages-layout';

// From app/, as the router names its files.
const THREAD_ROUTE_FILE = './messages/[id].tsx';

export default function MessagesRouteLayout() {
  // On the web a route's code, and then what draws a ready thread, arrive when a thread first opens.
  // Both are fetched with the inbox, so a press on a row leaves no blank page behind it. Code that
  // does not come is asked for again by the thread itself.
  useEffect(() => {
    Promise.resolve(THREAD_ROUTE_FILE)
      .then(routeContext)
      .catch(() => undefined);
    loadThreadReady().catch(() => undefined);
  }, []);
  return (
    <MessagesLayout>
      <Stack screenOptions={{ headerShown: false }} />
    </MessagesLayout>
  );
}
