import { useLocalSearchParams } from 'expo-router';

// The screen's own module, not the feature's index, so the route carries no other screen (D-994).
import { ThreadScreen } from '@/features/messages/screens/thread-screen';

export default function MessageThreadRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <ThreadScreen routeId={id} />;
}
