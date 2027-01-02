import type { JSX } from 'react';

import { Dialog } from '@/ui/components/dialog';

import { useInboxT } from './inbox-t';

type ConfirmProps = { open: boolean; onCancel: () => void; onConfirm: () => void };
/** The other person of a private chat; null in any other. */
type SealedProps = { sealedWith?: string | null };

/**
 * The dialog that confirms deleting a conversation: it goes for the viewer only. Cancel comes
 * first and nothing is chosen for the person.
 */
export function DeleteConversationDialog({
  open,
  isGroup = false,
  sealedWith = null,
  onCancel,
  onConfirm,
}: ConfirmProps & SealedProps & { isGroup?: boolean }): JSX.Element {
  const { t } = useInboxT();
  return (
    <Dialog
      open={open}
      onClose={onCancel}
      size="sm"
      title={t('messages:delete.title')}
      body={
        isGroup
          ? t('sealed:deleteGroup')
          : sealedWith === null
            ? t('messages:delete.body')
            : t('sealed:delete', { name: sealedWith })
      }
      actions={[
        {
          label: t('common:cancel'),
          variant: 'quiet',
          onPress: onCancel,
          testID: 'messages.dialog-cancel',
        },
        {
          label: t('messages:delete.confirm'),
          variant: 'destructive',
          onPress: onConfirm,
          testID: 'messages.delete-confirm',
        },
      ]}
      testID="messages.delete-dialog"
    />
  );
}

/** The dialog that confirms removing a message: it goes for everybody in the chat. */
export function RemoveMessageDialog({
  open,
  inRoom = false,
  isSealed = false,
  sealedWith = null,
  onCancel,
  onConfirm,
}: ConfirmProps &
  SealedProps & {
    inRoom?: boolean;
    /** Of a private group: no report can include it. */
    isSealed?: boolean;
  }): JSX.Element {
  const { t } = useInboxT();
  return (
    <Dialog
      open={open}
      onClose={onCancel}
      size="sm"
      title={t('messages:remove.title')}
      body={
        sealedWith !== null
          ? t('sealed:remove', { name: sealedWith })
          : inRoom
            ? isSealed
              ? t('sealed:removeGroup')
              : t('messages:remove.bodyRoom')
            : t('messages:remove.body')
      }
      actions={[
        {
          label: t('common:cancel'),
          variant: 'quiet',
          onPress: onCancel,
          testID: 'messages.dialog-cancel',
        },
        {
          label: t('messages:remove.confirm'),
          variant: 'destructive',
          onPress: onConfirm,
          testID: 'messages.remove-confirm',
        },
      ]}
      testID="messages.remove-dialog"
    />
  );
}

/** The one way out of a group or a discussion. Staying comes first. */
export function LeaveChatDialog({
  open,
  discussion,
  isLast,
  onCancel,
  onConfirm,
}: ConfirmProps & {
  discussion: boolean;
  /** Nobody else is in the group: it ends with this person. */
  isLast: boolean;
}): JSX.Element {
  const { t } = useInboxT();
  return (
    <Dialog
      open={open}
      onClose={onCancel}
      size="sm"
      title={discussion ? t('messages:leave.title') : t('messages:members.handOverTitle')}
      body={
        discussion
          ? t('messages:leave.body')
          : isLast
            ? t('messages:leave.bodyLast')
            : t('messages:leave.bodyGroup')
      }
      actions={[
        {
          label: t('messages:leave.stay'),
          variant: 'quiet',
          onPress: onCancel,
          testID: 'messages.leave-stay',
        },
        {
          label: discussion ? t('messages:leave.confirm') : t('sealed:group.leave'),
          variant: 'destructive',
          onPress: onConfirm,
          testID: 'messages.leave-confirm',
        },
      ]}
      testID="messages.leave-dialog"
    />
  );
}
