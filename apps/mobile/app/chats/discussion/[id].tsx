import { useLocalSearchParams } from 'expo-router';

// The screen's own module, not the feature's index, so the route carries no other screen (D-994).
import { RoomScreen } from '@/features/messages/screens/room-screen';

export default function DiscussionRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <RoomScreen kind="discussion" routeId={id} />;
}
