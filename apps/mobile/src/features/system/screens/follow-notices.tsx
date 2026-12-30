import type { TFunction } from '@citizenrun/shared';
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';

import { openRoom } from '@/lib/discuss';
import { listenToFollows } from '@/lib/follow-notices';
import type { FollowNotice } from '@/lib/follow-notices';
import { hideToast, showToast } from '@/ui/components/toast';

const TEST_ID = 'follow-notice';

type FollowChat = { state: string; roomId: string | null };

/** What the server says of the discussion; null where it says nothing. */
function chatOf(response: unknown): FollowChat | null {
  if (typeof response !== 'object' || response === null || !('chat' in response)) return null;
  const { chat } = response;
  if (typeof chat !== 'object' || chat === null || !('state' in chat)) return null;
  if (typeof chat.state !== 'string') return null;
  const roomId = 'roomId' in chat && typeof chat.roomId === 'string' ? chat.roomId : null;
  return { state: chat.state, roomId };
}

function followedText(state: string, t: TFunction): string {
  switch (state) {
    case 'joined':
      return t('common:ui.followed.joined');
    case 'pending':
      return t('common:ui.followed.pending');
    case 'full':
      return t('common:ui.followed.full');
    case 'chat_limit':
      return t('common:ui.followed.chatLimit');
    case 'left':
      return t('common:ui.followed.left');
    default:
      return t('common:ui.followed.noChat');
  }
}

function show({ following, response, isStillHere, onUndo }: FollowNotice, t: TFunction): void {
  const chat = chatOf(response);
  if (following) {
    // An earlier "Unfollowed" is no longer so.
    hideToast(TEST_ID);
    // The button says that it follows: with no discussion to speak of there is nothing to add.
    if (chat === null || chat.state === 'paused') return;
    const { state, roomId } = chat;
    showToast({
      kind: 'success',
      text: followedText(state, t),
      ...(state === 'joined' && roomId !== null
        ? {
            action: {
              label: t('common:ui.followed.openChat'),
              onPress: () => {
                if (isStillHere()) openRoom(roomId);
              },
              testID: 'follow-notice.open-chat',
            },
          }
        : {}),
      testID: TEST_ID,
    });
    return;
  }
  const stays = chat?.state === 'joined' || chat?.state === 'pending';
  showToast({
    kind: 'info',
    text: stays ? t('common:ui.unfollowed.chatStays') : t('common:ui.unfollowed.plain'),
    action: {
      label: t('common:ui.unfollowed.undo'),
      onPress: () => {
        if (isStillHere()) onUndo();
      },
      testID: 'follow-notice.undo',
    },
    testID: TEST_ID,
  });
}

/**
 * Says what a follow or an unfollow came to, over whatever screen is open (D-1175). An unfollow never
 * ends a chat, and where the person is in one the notice says so. Undo is a follow like any other.
 */
export function FollowNotices(): null {
  const { t } = useTranslation('common');
  useEffect(
    () =>
      listenToFollows((notice) => {
        // The typed t accepts catalog keys only; the texts above are all of them.
        show(notice, t as unknown as TFunction);
      }),
    [t],
  );
  return null;
}
