import { dmPath } from '@/lib/chat-paths';
import type { Href } from '@/lib/view-models/common.types';

/** Where a made offer leads: the help thread when one was opened (E-HELP-01), else nowhere. */
export function afterOffer(conversationId: string | null): Href | null {
  return conversationId === null ? null : dmPath(conversationId);
}
