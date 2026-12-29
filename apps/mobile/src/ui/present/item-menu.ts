import type { TFunction } from '@citizenrun/shared';

import type { ItemMenu } from '@/lib/view-models/common.types';
import type { MenuProps } from '@/ui/components/menu';

type MenuItem = MenuProps['items'][number];

/** What the menu's words need of the item it stands on. */
export type ItemMenuContext = {
  /** The handle of the account a block would block; null where the menu offers no block. */
  handle: string | null;
  /** How Delete is worded: "Delete post" on a post, the plain word elsewhere. */
  deleteLabel: 'post' | 'comment' | 'plain';
};

/**
 * C-Menu's items for the three-dot menu of a post, a comment, a profile or a page: Share, Report,
 * Block, "Remove my tag" and Delete, in that order, each only where the view-model offers it.
 * Delete is the one destructive item and comes last. A block names the account, so with no handle
 * it is not offered.
 */
export function presentItemMenu(
  menu: ItemMenu,
  t: TFunction,
  ctx: ItemMenuContext,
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
      label: t('common:report'),
      icon: 'report',
      onSelect: menu.onReport,
    });
  }
  if (menu.onReportDiscussion != null) {
    items.push({
      id: 'report-discussion',
      label: t('safety:report.discussion'),
      icon: 'report',
      onSelect: menu.onReportDiscussion,
    });
  }
  if (menu.onBlock !== null && ctx.handle !== null) {
    items.push({
      id: 'block',
      label: t('common:block', { handle: ctx.handle }),
      icon: 'block',
      onSelect: menu.onBlock,
    });
  }
  if (menu.onRemoveTag !== null) {
    items.push({
      id: 'remove-tag',
      label: t('post:menu.removeTag'),
      icon: 'tag',
      onSelect: menu.onRemoveTag,
    });
  }
  if (menu.onDelete !== null) {
    items.push({
      id: 'delete',
      label: ctx.deleteLabel === 'post' ? t('post:menu.delete') : t('common:delete'),
      icon: 'trash',
      destructive: true,
      onSelect: menu.onDelete,
    });
  }
  return items;
}
