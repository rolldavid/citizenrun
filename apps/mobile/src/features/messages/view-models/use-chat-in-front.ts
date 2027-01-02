import { useFocusEffect } from 'expo-router';
import { useCallback } from 'react';

import { useAppFocused } from '@/lib/app-activity';
import type { ChatOnScreen, OpenChats } from '@/lib/protected-chats';
import { useIsOnline } from '@/lib/view-models/query';

/** The client itself asks nothing when it is told again sooner than after twenty seconds. */
const LOOK_AGAIN_MS = 30_000;

/**
 * Says that this chat is on the screen, when it comes there and every half minute after that, while the app
 * is in front. What the server told this page and never arrived is found that way, such as the return of
 * the other person, who can write only once this device has heard of it.
 */
export function useChatInFront(
  chats: Pick<OpenChats['chats'], 'inFront'>,
  chat: ChatOnScreen | null,
): void {
  const isInFront = useAppFocused();
  const isOnline = useIsOnline();
  useFocusEffect(
    useCallback(() => {
      if (chat === null || !isInFront || !isOnline) return;
      const look = (): void => {
        chats.inFront({ chat }).catch(() => undefined);
      };
      look();
      const timer = setInterval(look, LOOK_AGAIN_MS);
      return () => {
        clearInterval(timer);
      };
    }, [chat, chats, isInFront, isOnline]),
  );
}
