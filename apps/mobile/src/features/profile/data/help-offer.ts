import { newDmPath } from '@/lib/chat-paths';
import type { Href } from '@/lib/view-models/common.types';

/** Where a made offer leads: to that person where the two have a chat already (E-HELP-01), else nowhere. */
export function afterOffer(userId: string, conversationId: string | null): Href | null {
  return conversationId === null ? null : newDmPath(userId);
}
