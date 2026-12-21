import { useLocalSearchParams } from 'expo-router';

// The screen's own module, not the feature's index, so the route carries no other screen (D-994).
import { InboxScreen } from '@/features/messages/screens/inbox-screen';

export default function MessagesRoute() {
  const { share } = useLocalSearchParams<{ share?: string }>();
  return <InboxScreen box="inbox" {...(share === undefined ? {} : { share })} />;
}
