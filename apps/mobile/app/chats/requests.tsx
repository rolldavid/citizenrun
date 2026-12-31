import { Redirect } from 'expo-router';

import { CHATS_PATH } from '@/lib/chat-paths';

/** Whoever asks stands in the list of chats. This address is in links and notifications from before. */
export default function ChatRequestsRoute() {
  return <Redirect href={CHATS_PATH} />;
}
