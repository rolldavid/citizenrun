import { assertNever } from '@citizenrun/shared';
import { useTranslation } from 'react-i18next';

import type { NavBadge, NavItemId } from '@/lib/nav-items';
import type { IconName } from '@/ui/icons';

/** The icon of a destination: filled where the person is. The bar and both rails draw the same. */
export function navIcon(item: NavItemId, active: boolean): IconName {
  switch (item) {
    case 'explore':
      return active ? 'exploreFilled' : 'explore';
    case 'campaigns':
      return active ? 'bookmarkFilled' : 'bookmark';
    case 'chats':
      return active ? 'chatsFilled' : 'chats';
    case 'activity':
      return active ? 'activityFilled' : 'activity';
    case 'profile':
      return active ? 'profileFilled' : 'profile';
    default:
      return assertNever(item);
  }
}

export type NavWords = {
  label: (item: NavItemId) => string;
  /** What a screen reader says: the label, with the count where something waits, or that something does. */
  name: (item: NavItemId, badge: NavBadge) => string;
};

export function useNavWords(): NavWords {
  const { t } = useTranslation('common');
  const label = (item: NavItemId): string => {
    switch (item) {
      case 'explore':
        return t('ui.nav.explore');
      case 'campaigns':
        return t('ui.nav.campaigns');
      case 'chats':
        return t('ui.nav.chats');
      case 'activity':
        return t('ui.nav.activity');
      case 'profile':
        return t('ui.nav.profile');
      default:
        return assertNever(item);
    }
  };
  return {
    label,
    name: (item, badge) => {
      if (badge === 'some') return t('ui.nav.itemNew', { item: label(item) });
      return badge > 0 ? t('ui.nav.itemUnread', { item: label(item), count: badge }) : label(item);
    },
  };
}

/** The id of the count of chats: the one count a journey reads on its way into them. */
export const CHATS_BADGE = 'messages.unread-badge';
