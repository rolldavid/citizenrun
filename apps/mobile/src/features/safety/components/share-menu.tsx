import { assertNever } from '@citizenrun/shared';
import type { TFunction } from '@citizenrun/shared';
import { useEffect, useRef, useState } from 'react';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';

import { useSharesOpen } from '@/lib/shares-open';
import type { ShareMenuItemId, ShareMenuViewModel } from '@/lib/view-models/common.types';
import { Menu } from '@/ui/components/menu';
import type { MenuProps } from '@/ui/components/menu';
import { showToast } from '@/ui/components/toast';

import { useSafetyT } from './use-safety-t';

type MenuItem = MenuProps['items'][number];
type ShareNotice = NonNullable<ShareMenuViewModel['notice']>;
type ExtraItemId = ShareMenuViewModel['extraItems'][number]['id'];

/** The catalogs the rows after the device's own are worded from. */
const EXTRA_NAMESPACES = ['post', 'office', 'messages'] as const;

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

/** One row after the device's own: a repost, an office shared with followers, or a message. */
function extraItemOf(id: ExtraItemId, t: TFunction, onSelect: () => void): MenuItem {
  switch (id) {
    case 'repost':
      return { id: 'repost', label: t('post:repost.action'), icon: 'repost', onSelect };
    case 'shareToFollowers':
      return {
        id: 'share-to-followers',
        label: t('office:share.toFollowers'),
        icon: 'repost',
        onSelect,
      };
    case 'sendInMessage':
      return {
        id: 'send-in-message',
        label: t('messages:share.send'),
        icon: 'messages',
        onSelect,
      };
    default:
      return assertNever(id);
  }
}

function noticeText(kind: ShareNotice['kind'], t: TFunction): string {
  switch (kind) {
    case 'copied':
      return t('common:device.share.copied');
    case 'failed':
      return t('common:device.share.failed');
    default:
      return assertNever(kind);
  }
}

/**
 * The share menu (PM-share): one C-Menu by the control that opened it, a sheet on a phone, with the
 * items the view-model lists, in its order. A chosen item runs inside the press itself (D-184), and
 * the view-model closes the menu when the share ends. C-Menu asks to close before it acts, and
 * closing gives up the share that was prepared, so that request is passed on only when no item was
 * chosen. Each new notice of the view-model is said once, in a toast. The rows the view-model lists
 * as extra follow the device's own, or stand first while sharing is open, in its order; choosing one
 * closes the menu through the view-model before what it opens appears.
 */
export function ShareMenu({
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
  const { onClose, onSelect, notice } = vm;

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

  // The words of the latest render, and the last notice said. A notice already there when the menu
  // is first drawn is not said again.
  const words = useRef(t);
  useEffect(() => {
    words.current = t;
  });
  const seq = notice?.seq ?? null;
  const kind = notice?.kind ?? null;
  const said = useRef(seq);
  useEffect(() => {
    if (seq !== null && kind !== null && seq !== said.current) {
      showToast({
        kind: kind === 'copied' ? 'success' : 'error',
        text: noticeText(kind, words.current),
      });
    }
    said.current = seq;
  }, [seq, kind]);

  const own = vm.items.map((id) =>
    itemOf(id, t, () => {
      // An item was chosen: the close asked for a moment ago is not a dismissal.
      setAsked((count) => count - 1);
      onSelect(id);
    }),
  );
  const extras = vm.extraItems.map((item) =>
    extraItemOf(item.id, extraT, () => {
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
