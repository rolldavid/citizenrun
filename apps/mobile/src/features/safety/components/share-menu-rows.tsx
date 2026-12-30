import { assertNever } from '@citizenrun/shared';
import type { TFunction } from '@citizenrun/shared';
import { useEffect, useRef, useState } from 'react';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';

import { useSharesOpen } from '@/lib/shares-open';
import type { ShareMenuItemId, ShareMenuViewModel } from '@/lib/view-models/common.types';
import { Menu } from '@/ui/components/menu';
import type { MenuProps } from '@/ui/components/menu';

import { useSafetyT } from './use-safety-t';

type MenuItem = MenuProps['items'][number];

/** The catalog the row after the device's own is worded from. */
const EXTRA_NAMESPACES = ['messages'] as const;

/** One row of the menu. Its words never name a platform: what is offered comes from the view-model. */
function itemOf(id: ShareMenuItemId, t: TFunction, onSelect: () => void): MenuItem {
  switch (id) {
    case 'shareImage':
      return {
        id: 'share-image',
        label: t('common:device.share.shareImage'),
        icon: 'share',
        onSelect,
      };
    case 'shareLink':
      return {
        id: 'share-link',
        label: t('common:device.share.shareLink'),
        icon: 'share',
        onSelect,
      };
    case 'copyLink':
      return {
        id: 'copy-link',
        label: t('common:device.share.copyLink'),
        icon: 'link',
        onSelect,
      };
    case 'downloadImage':
      return {
        id: 'download-image',
        label: t('common:device.share.downloadImage'),
        icon: 'image',
        onSelect,
      };
    default:
      return assertNever(id);
  }
}

/** The row after the device's own: a message. */
function messageItem(t: TFunction, onSelect: () => void): MenuItem {
  return { id: 'send-in-message', label: t('messages:share.send'), icon: 'messages', onSelect };
}

/**
 * The rows of the share menu (PM-share): one C-Menu by the control that opened it, a sheet on a
 * phone, with the items the view-model lists, in its order. A chosen item runs inside the press
 * itself (D-184), and the view-model closes the menu when the share ends. C-Menu asks to close before
 * it acts, and closing gives up the share that was prepared, so that request is passed on only when
 * no item was chosen. The rows the view-model lists as extra follow the device's own, or stand first
 * while sharing is open, in its order; choosing one closes the menu through the view-model before
 * what it opens appears.
 */
export function ShareMenuRows({
  vm,
  anchor,
}: {
  vm: ShareMenuViewModel;
  anchor: MenuProps['anchor'];
}): JSX.Element {
  const t = useSafetyT();
  const { t: extra } = useTranslation(EXTRA_NAMESPACES);
  // The typed t accepts catalog keys only; the rows pass each key as a plain string.
  const extraT = extra as unknown as TFunction;
  const { onClose, onSelect } = vm;

  // How many closes C-Menu has asked for that no chosen item took back, and how many of them were
  // passed on. A chosen item takes back the close asked for in the same press, so the count stands
  // still and nothing is passed on.
  const [asked, setAsked] = useState(0);
  const passed = useRef(0);
  const latestClose = useRef(onClose);
  useEffect(() => {
    latestClose.current = onClose;
  });
  useEffect(() => {
    if (asked > passed.current) {
      latestClose.current();
    }
    passed.current = asked;
  }, [asked]);

  const own = vm.items.map((id) =>
    itemOf(id, t, () => {
      // An item was chosen: the close asked for a moment ago is not a dismissal.
      setAsked((count) => count - 1);
      onSelect(id);
    }),
  );
  const extras = vm.extraItems.map((item) =>
    messageItem(extraT, () => {
      // The row closes the menu itself, before the dialog or the picker it opens.
      setAsked((count) => count - 1);
      item.onSelect();
    }),
  );
  // As in the share window, what stays in the app comes before what leaves it.
  const items = useSharesOpen() ? [...extras, ...own] : [...own, ...extras];

  return (
    <Menu
      open={vm.open}
      onClose={() => {
        setAsked((count) => count + 1);
      }}
      anchor={anchor}
      items={items}
      label={t('common:device.share.share')}
      testID="safety.share-menu"
    />
  );
}
