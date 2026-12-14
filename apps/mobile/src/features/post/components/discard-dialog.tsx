import type { JSX } from 'react';

import type { CreateViewModel } from '@/features/post/view-models/create.types';
import { Dialog } from '@/ui/components/dialog';

import { usePostT } from './use-post-t';

/**
 * The question asked before a post that was started is lost. Keeping it is the quiet action; the
 * destructive one comes last and never holds the focus when the dialog opens.
 */
export function DiscardDialog({ vm }: { vm: CreateViewModel }): JSX.Element {
  const { t } = usePostT();
  return (
    <Dialog
      open={vm.confirmDiscard}
      onClose={vm.onKeepEditing}
      size="sm"
      title={t('post:create.discardTitle')}
      body={t('post:create.discardBody')}
      actions={[
        {
          label: t('post:create.keep'),
          variant: 'quiet',
          onPress: vm.onKeepEditing,
          testID: 'post.keep',
        },
        {
          label: t('post:create.discard'),
          variant: 'destructive',
          onPress: vm.onDiscard,
          testID: 'post.discard',
        },
      ]}
      testID="post.discard-dialog"
    />
  );
}
