import type { ConversationLookup, UserProfile, UserSummary } from '@citizenrun/shared';
import { useLookupConversation } from '@citizenrun/shared/api';
import { useEffect, useRef } from 'react';

import { rememberRecipient } from '@/lib/share-handoff';
import type { Href } from '@/lib/view-models/common.types';

const NEW_PAIR_PREFIX = '/messages/to-';

/** The summary part of a profile, the person the thread's app bar names before the first message. */
function summaryOf(profile: UserProfile): UserSummary {
  return {
    id: profile.id,
    handle: profile.handle,
    name: profile.name,
    avatar: profile.avatar,
    claimedPerson: profile.claimedPerson,
    viewer: profile.viewer,
  };
}

/** "Message" on a user's profile: the existing conversation, else the new-pair route; null when the viewer may not message. */
export function useMessageHref(profile: UserProfile | null): Href | null {
  // L-can-message is the only gate: the policy, the block rule and an open account are the API's.
  const userId = profile !== null && !profile.isSelf && profile.canMessage ? profile.id : null;
  // E-MSG-13 under its generated key, the entry the thread reads; never asked without the button,
  // so a blocked pair's 404 is never requested (INV-31).
  const lookup = useLookupConversation<ConversationLookup>(userId ?? '', {
    query: { enabled: userId !== null },
  });
  const conversationId = userId === null ? null : (lookup.data?.conversation?.id ?? null);
  // While the lookup loads or after it fails, the new-pair route: SCR-messages-id resolves it (PC6B-29).
  const href: Href | null =
    userId === null
      ? null
      : conversationId !== null
        ? `/messages/${conversationId}`
        : `${NEW_PAIR_PREFIX}${userId}`;

  const latest = useRef(profile);
  useEffect(() => {
    latest.current = profile;
  });
  // A new pair's thread has no conversation to name the other person: it reads them from memory.
  useEffect(() => {
    const current = latest.current;
    if (href === null || !href.startsWith(NEW_PAIR_PREFIX)) return;
    if (current === null || current.id !== userId) return;
    rememberRecipient(summaryOf(current));
  }, [href, userId]);

  return href;
}
