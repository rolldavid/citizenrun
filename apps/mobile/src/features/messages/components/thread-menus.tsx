import type { JSX, RefObject } from 'react';
import type { HostInstance } from 'react-native';

import { Menu } from '@/ui/components/menu';
import type { MenuProps } from '@/ui/components/menu';

import type { ThreadMessage, ThreadReady } from '../view-models/thread.types';

import { useInboxT } from './inbox-t';

type Item = MenuProps['items'][number];

/**
 * The menu of a conversation, behind the bar's button. A pair with no conversation yet can only
 * be blocked; a request someone sent can be reported and blocked; any other conversation can be
 * muted, reported, blocked and deleted, in that order. Choosing a row closes the menu first, so
 * the dialog or the sheet it opens finds no layer still up.
 */
export function ConversationMenu({
  vm,
  open,
  onClose,
  anchor,
  onAskDelete,
}: {
  vm: ThreadReady;
  open: boolean;
  onClose: () => void;
  anchor: RefObject<HostInstance | null>;
  onAskDelete: () => void;
}): JSX.Element {
  const { t } = useInboxT();
  const { conversation, other } = vm;

  const seal = vm.seal ?? null;
  // Whether it is a request is what this device knows. Without a chat of its own the server says it.
  const isRequest = seal?.isRequest ?? conversation?.state === 'request_incoming';
  const encrypted: Item[] =
    seal === null
      ? []
      : [
          {
            id: 'encrypted',
            label: t('sealed:encrypted'),
            icon: 'lock',
            onSelect: seal.onDetails,
          },
        ];
  const block: Item = {
    id: 'block',
    label: t('common:block', { handle: other.user.handle }),
    icon: 'block',
    onSelect: () => {
      vm.block.onOpen({ userId: other.user.id, handle: other.user.handle });
    },
  };
  let items: Item[] = [block];
  if (conversation !== null || isRequest) {
    const report: Item = {
      id: 'report',
      // A private chat is reported by its person, never by what is in it.
      label: seal === null ? t('messages:menu.report') : t('sealed:report.report'),
      icon: 'report',
      onSelect: () => {
        if (seal !== null) seal.onReport();
        else if (conversation !== null) {
          vm.report.onOpen({ type: 'conversation', id: conversation.id });
        }
      },
    };
    const remove: Item = {
      id: 'delete',
      label: t('messages:menu.delete'),
      icon: 'trash',
      destructive: true,
      onSelect: onAskDelete,
    };
    items = isRequest
      ? // Who asked is not told that a request was deleted.
        [report, block, remove]
      : [
          {
            id: 'mute',
            label: vm.muted ? t('messages:menu.unmute') : t('messages:menu.mute'),
            icon: 'mute',
            onSelect: vm.onToggleMute,
          },
          report,
          block,
          ...(seal?.canDelete === false ? [] : [remove]),
        ];
  }

  return (
    <Menu
      open={open}
      onClose={onClose}
      anchor={anchor}
      items={[...encrypted, ...items]}
      label={t('messages:menu.open')}
      testID="messages.menu-list"
    />
  );
}

/**
 * The menu of one message, behind a long press or its more button: report it, or remove one's
 * own. Text cannot be copied from here.
 */
export function BubbleMenu({
  message,
  isSealed,
  open,
  onClose,
  anchor,
  onAskRemove,
}: {
  /** No single message of a private chat can be reported. */
  isSealed: boolean;
  /** Null before a menu was ever opened. A menu that is closing keeps its message. */
  message: ThreadMessage | null;
  open: boolean;
  onClose: () => void;
  anchor: RefObject<HostInstance | null>;
  onAskRemove: () => void;
}): JSX.Element {
  const { t } = useInboxT();
  const items: Item[] = [];
  const onReport = isSealed ? null : (message?.onReport ?? null);
  if (onReport !== null) {
    items.push({
      id: 'report',
      label: t('messages:bubbleMenu.report'),
      icon: 'report',
      onSelect: onReport,
    });
  }
  if (message !== null && message.onRemove !== null) {
    items.push({
      id: 'remove',
      label: t('messages:bubbleMenu.remove'),
      icon: 'trash',
      destructive: true,
      onSelect: onAskRemove,
    });
  }
  return (
    <Menu
      open={open && items.length > 0}
      onClose={onClose}
      anchor={anchor}
      items={items}
      label={t('messages:bubbleMenu.label')}
      testID="messages.bubble-menu"
    />
  );
}
