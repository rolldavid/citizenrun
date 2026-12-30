import type { ConversationLookup, UserProfile, UserSummary } from '@citizenrun/shared';
import { useLookupConversation } from '@citizenrun/shared/api';
import { useEffect, useRef } from 'react';

import { newDmPath } from '@/lib/chat-paths';
import { rememberRecipient } from '@/lib/share-handoff';
import type { Href } from '@/lib/view-models/common.types';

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

/**
 * "Message" on a user's profile: the address of that person, whatever conversation the server has for
 * them, so that the thread knows who was meant. Null when the viewer may not message.
 */
export function useMessageHref(profile: UserProfile | null): Href | null {
  // L-can-message is the only gate: the policy, the block rule and an open account are the API's.
  const userId = profile !== null && !profile.isSelf && profile.canMessage ? profile.id : null;
  // E-MSG-13 under its generated key, asked ahead for the thread, which reads the entry; never asked
  // without the button, so a blocked pair's 404 is never requested (INV-31).
  useLookupConversation<ConversationLookup>(userId ?? '', {
    query: { enabled: userId !== null },
  });
  // SCR-messages-id finds the conversation of the two (PC6B-29).
  const href: Href | null = userId === null ? null : newDmPath(userId);

  const latest = useRef(profile);
  useEffect(() => {
    latest.current = profile;
  });
  // The address names nobody in words: the thread reads them from memory.
  useEffect(() => {
    const current = latest.current;
    if (current === null || current.id !== userId) return;
    rememberRecipient(summaryOf(current));
  }, [userId]);

  return href;
}
