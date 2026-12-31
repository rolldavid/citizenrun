import type { JSX } from 'react';

import { Dialog } from '@/ui/components/dialog';

import { shownFileName } from '@/lib/private-files';

import { useSealedT } from './use-sealed-t';

type Asked = { open: boolean; onCancel: () => void; onConfirm: () => void };

/** Signing out with the one device the private chats are on. Staying comes first. */
export function SignOutDialog({
  open,
  inBrowser,
  onCancel,
  onConfirm,
}: Asked & { inBrowser: boolean }): JSX.Element {
  const { t } = useSealedT();
  return (
    <Dialog
      open={open}
      onClose={onCancel}
      size="sm"
      title={inBrowser ? t('sealed:signOut.browserTitle') : t('sealed:signOut.title')}
      body={inBrowser ? t('sealed:signOut.browserBody') : t('sealed:signOut.body')}
      actions={[
        {
          label: t('common:cancel'),
          variant: 'quiet',
          onPress: onCancel,
          testID: 'sealed.sign-out-cancel',
        },
        {
          label: t('sealed:signOut.confirm'),
          variant: 'destructive',
          onPress: onConfirm,
          testID: 'sealed.sign-out-confirm',
        },
      ]}
      testID="sealed.sign-out-dialog"
    />
  );
}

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
