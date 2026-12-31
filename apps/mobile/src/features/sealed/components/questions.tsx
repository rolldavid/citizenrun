import type { JSX } from 'react';

import { Dialog } from '@/ui/components/dialog';

import { shownFileName } from '../files';

import { useSealedT } from './use-sealed-t';

type Asked = { open: boolean; onCancel: () => void; onConfirm: () => void };

/** Before a program or a script is saved: nobody but the sender has seen what is in it. */
export function SaveFileDialog({
  open,
  name,
  onCancel,
  onConfirm,
}: Asked & { name: string }): JSX.Element {
  const { t } = useSealedT();
  return (
    <Dialog
      open={open}
      onClose={onCancel}
      size="sm"
      title={t('sealed:file.title')}
      body={t('sealed:file.body', { name: shownFileName(name) })}
      actions={[
        {
          label: t('common:cancel'),
          variant: 'quiet',
          onPress: onCancel,
          testID: 'sealed.file-cancel',
        },
        {
          label: t('sealed:file.save'),
          variant: 'secondary',
          onPress: onConfirm,
          testID: 'sealed.file-save',
        },
      ]}
      testID="sealed.file-dialog"
    />
  );
}

/** Before somebody without a passkey signs out or removes their chats. Closed, nothing has happened. */
export function KeepChatsDialog({
  open,
  before,
  onClose,
  onKeep,
  onLeave,
}: {
  open: boolean;
  before: 'signOut' | 'remove';
  onClose: () => void;
  /** Makes the passkey; the person stays signed in. */
  onKeep: () => void;
  /** What they had pressed goes on. */
  onLeave: () => void;
}): JSX.Element {
  const { t } = useSealedT();
  return (
    <Dialog
      open={open}
      onClose={onClose}
      size="sm"
      title={t('sealed:card.recovery')}
      actions={[
        {
          label: before === 'signOut' ? t('sealed:card.signOut') : t('sealed:settings.remove'),
          variant: 'quiet',
          onPress: onLeave,
          testID: 'sealed.keep-leave',
        },
        {
          label: t('sealed:card.protect'),
          variant: 'primary',
          onPress: onKeep,
          testID: 'sealed.keep-chats',
        },
      ]}
      testID="sealed.keep-dialog"
    />
  );
}
