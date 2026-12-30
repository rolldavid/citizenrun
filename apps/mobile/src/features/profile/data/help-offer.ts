import { dmPath } from '@/lib/chat-paths';
import type { Href } from '@/lib/view-models/common.types';

/** Where a made offer leads: the chat of the two where the server names one (E-HELP-01), else nowhere. */
export function afterOffer(conversationId: string | null): Href | null {
  return conversationId === null ? null : dmPath(conversationId);
}
