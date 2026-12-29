import { dmPath } from '@/lib/chat-paths';
import type { FeedOriginEvent } from '@/lib/navigation';
import type { Href } from '@/lib/view-models/common.types';

/** Where a made offer leads: the help thread when one was opened (E-HELP-01), else nowhere. */
export function afterOffer(conversationId: string | null): Href | null {
  return conversationId === null ? null : dmPath(conversationId);
}

/**
 * The feed event a press on "I'll help" reports when the page was opened from a feed item: only a
 * press that makes an offer, never a withdrawal, a press while one is in flight or a signed-out press.
 */
export function helpPressEvent(at: {
  offered: boolean;
  sending: boolean;
  signedIn: boolean;
}): FeedOriginEvent | null {
  return at.signedIn && !at.offered && !at.sending ? 'help' : null;
}
