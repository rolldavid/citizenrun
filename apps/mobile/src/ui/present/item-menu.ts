import type { TFunction } from '@citizenrun/shared';

import type { ItemMenu } from '@/lib/view-models/common.types';
import type { MenuProps } from '@/ui/components/menu';

type MenuItem = MenuProps['items'][number];

/**
 * C-Menu's items for the three-dot menu of a page or a profile: Share, Report, then Block, each only
 * where the view-model offers it. A block names the account.
 */
export function presentItemMenu(
  menu: ItemMenu,
  t: TFunction,
  ctx: { handle: string },
): MenuProps['items'] {
  const items: MenuItem[] = [];
  if (menu.onShare !== null) {
    items.push({
      id: 'share',
      label: t('common:device.share.share'),
      icon: 'share',
      onSelect: menu.onShare,
    });
  }
  if (menu.onReport !== null) {
    items.push({
      id: 'report',
      label: t('common:ui.message.report'),
      icon: 'report',
      onSelect: menu.onReport,
    });
  }
  if (menu.onBlock !== null) {
    items.push({
      id: 'block',
      label: t('common:block', { handle: ctx.handle }),
      icon: 'block',
      onSelect: menu.onBlock,
    });
  }
  return items;
}
