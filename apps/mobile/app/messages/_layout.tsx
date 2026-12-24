import { Stack } from 'expo-router';
import { ctx as routeContext } from 'expo-router/_ctx';
import { useEffect } from 'react';

// The screen's own module, not the feature's index, so the route carries no other screen (D-994).
import { MessagesLayout } from '@/features/messages/screens/messages-layout';

// From app/, as the router names its files.
const THREAD_ROUTE_FILE = './messages/[id].tsx';

export default function MessagesRouteLayout() {
  // On the web a route's code arrives when it first opens; the thread's is fetched with the inbox,
  // so a press on a row leaves no blank page behind it.
  useEffect(() => {
    Promise.resolve(THREAD_ROUTE_FILE)
      .then(routeContext)
      .catch(() => undefined);
  }, []);
  return (
    <MessagesLayout>
      <Stack screenOptions={{ headerShown: false }} />
    </MessagesLayout>
  );
}
