import type { DiscussionState, TFunction } from '@citizenrun/shared';

export type Way = {
  /** Null where the name, the kind and the button say it all. */
  sentence: string | null;
  action: 'join' | 'rejoin' | 'again' | null;
};

/** What is said to somebody who is not in a discussion, and the one thing they can do. */
export function wayOf(state: DiscussionState, justLeft: boolean, t: TFunction): Way {
  switch (state) {
    case 'none':
      return {
        sentence: justLeft ? t('messages:outside.justLeft') : null,
        action: 'join',
      };
    case 'left':
      return {
        sentence: justLeft ? t('messages:outside.justLeft') : t('messages:outside.left'),
        action: 'rejoin',
      };
    case 'joined':
    case 'pending':
      return { sentence: t('messages:outside.pending'), action: null };
    case 'full':
      return { sentence: t('messages:outside.full'), action: 'again' };
    case 'chat_limit':
      return { sentence: t('messages:outside.limit'), action: null };
    case 'paused':
      return { sentence: t('messages:outside.paused'), action: null };
    case 'closed':
      return { sentence: t('messages:outside.closed'), action: null };
    case 'unavailable':
      return { sentence: t('messages:outside.unavailable'), action: null };
  }
}
