import type { JSX } from 'react';

import { Dialog } from '@/ui/components/dialog';

import { useInboxT } from './inbox-t';

type ConfirmProps = { open: boolean; onCancel: () => void; onConfirm: () => void };

/**
 * The dialog that confirms deleting a conversation: it goes for the viewer only. Cancel comes
 * first and nothing is chosen for the person.
 */
export function DeleteConversationDialog({ open, onCancel, onConfirm }: ConfirmProps): JSX.Element {
  const { t } = useInboxT();
  return (
    <Dialog
      open={open}
      onClose={onCancel}
      size="sm"
      title={t('messages:delete.title')}
      body={t('messages:delete.body')}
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

/** The dialog that confirms removing one's own message: it goes for both members. */
export function RemoveMessageDialog({ open, onCancel, onConfirm }: ConfirmProps): JSX.Element {
  const { t } = useInboxT();
  return (
    <Dialog
      open={open}
      onClose={onCancel}
      size="sm"
      title={t('messages:remove.title')}
      body={t('messages:remove.body')}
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
