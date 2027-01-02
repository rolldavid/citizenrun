import type { JSX } from 'react';

import { shownFileName } from '@/lib/private-files';
import { Dialog } from '@/ui/components/dialog';

import { useSealedT } from './use-sealed-t';

export type SaveFile = {
  open: boolean;
  name: string;
  onCancel: () => void;
  onConfirm: () => void;
};

/** Before a program or a script is saved: nobody but the sender has seen what is in it. */
export function SaveFileDialog({ open, name, onCancel, onConfirm }: SaveFile): JSX.Element {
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
