import type { JSX, RefObject } from 'react';
import type { HostInstance } from 'react-native';

import { Menu } from '@/ui/components/menu';
import type { MenuProps } from '@/ui/components/menu';

import type { RoomEntry, RoomMember } from '../view-models/room.types';

import { useInboxT } from './inbox-t';
import { shutOf } from './room-composer';

type Item = MenuProps['items'][number];

/** The menu of a room, behind the bar's button. Leaving stands here alone, and asks first. */
export function RoomMenu({
  vm,
  open,
  onClose,
  anchor,
  onAskLeave,
}: {
  vm: RoomMember;
  open: boolean;
  onClose: () => void;
  anchor: RefObject<HostInstance | null>;
  onAskLeave: () => void;
}): JSX.Element {
  const { t } = useInboxT();
  const { room, seal } = vm;
  // A private group asks about itself, and tells nothing of what was written.
  const onReportRoom = seal?.onReport ?? vm.onReportRoom;
  const items: Item[] = [
    ...(seal === undefined
      ? []
      : [
          {
            id: 'encrypted',
            label: t('sealed:encrypted'),
            icon: 'lock',
            onSelect: seal.onDetails,
          } as const,
        ]),
    ...(vm.onOpenGroup === null
      ? []
      : [
          {
            id: 'members',
            label: t('messages:members.title'),
            icon: 'people',
            onSelect: vm.onOpenGroup,
          } as const,
        ]),
    {
      id: 'mute',
      label: room.muted ? t('messages:menu.unmute') : t('messages:menu.mute'),
      icon: 'mute',
      onSelect: vm.onToggleMute,
    },
    ...(onReportRoom === null
      ? []
      : [
          {
            id: 'report',
            label: t('messages:room.report'),
            icon: 'report',
            onSelect: onReportRoom,
          } as const,
        ]),
    ...(vm.seal?.shut?.reason === 'leaving'
      ? []
      : [
          {
            id: 'leave',
            label: t('messages:leave.confirm'),
            icon: 'logOut',
            destructive: true,
            disabled: vm.leaving,
            onSelect: onAskLeave,
          } as const,
        ]),
  ];
  return (
    <Menu
      open={open}
      onClose={onClose}
      anchor={anchor}
      items={items}
      label={t('messages:room.menu')}
      testID="messages.menu-list"
    />
  );
}

/** Nothing is answered where nothing can be written, nor while a question stands in the bar's place. */
function canWrite(vm: RoomMember): boolean {
  return vm.composer.closed === null && shutOf(vm) === null && vm.question == null;
}

/** The menu of one message of a room, behind a long press or its more button. */
export function RoomBubbleMenu({
  vm,
  entry,
  open,
  onClose,
  anchor,
  onReply,
  onAskRemove,
}: {
  vm: RoomMember;
  /** Null before a menu was ever opened. A menu that is closing keeps its message. */
  entry: RoomEntry | null;
  open: boolean;
  onClose: () => void;
  anchor: RefObject<HostInstance | null>;
  onReply: (messageId: string) => void;
  onAskRemove: (messageId: string) => void;
}): JSX.Element {
  const { t } = useInboxT();
  const items: Item[] = [];
  const message = entry?.local === null ? entry.message : null;
  // One that was not sent can be kept elsewhere: its words are all there is to do with it here.
  const unsent = entry?.local?.status === 'failed' ? entry.message : null;
  if (unsent !== null && unsent.body !== null) {
    items.push({
      id: 'copy',
      label: t('messages:room.copy'),
      icon: 'doc',
      onSelect: () => {
        vm.onCopy(unsent.id);
      },
    });
  }
  if (message !== null) {
    const { id, own, author, body, status, position, canRemove } = message;
    if (status === 'sent' && position !== null && canWrite(vm)) {
      items.push({
        id: 'reply',
        label: t('messages:room.reply'),
        icon: 'comment',
        onSelect: () => {
          onReply(id);
        },
      });
    }
    if (body !== null && body !== '') {
      items.push({
        id: 'copy',
        label: t('messages:room.copy'),
        icon: 'doc',
        onSelect: () => {
          vm.onCopy(id);
        },
      });
    }
    if (!own) {
      // No single message of a private group can be reported.
      if (vm.seal === undefined) {
        items.push({
          id: 'report',
          label: t('messages:bubbleMenu.report'),
          icon: 'report',
          onSelect: () => {
            vm.onReportMessage(id);
          },
        });
      }
      if (author !== null) {
        items.push({
          id: 'block',
          label: t('common:block', { handle: author.handle }),
          icon: 'block',
          onSelect: () => {
            vm.block.onOpen({ userId: author.id, handle: author.handle });
          },
        });
      }
    }
    if (canRemove) {
      items.push({
        id: 'remove',
        label: t('messages:bubbleMenu.remove'),
        icon: 'trash',
        destructive: true,
        onSelect: () => {
          onAskRemove(id);
        },
      });
    }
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
