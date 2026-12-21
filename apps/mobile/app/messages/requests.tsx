// The screen's own module, not the feature's index, so the route carries no other screen (D-994).
import { InboxScreen } from '@/features/messages/screens/inbox-screen';

export default function MessageRequestsRoute() {
  return <InboxScreen box="requests" />;
}
