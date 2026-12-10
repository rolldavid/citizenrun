import { useState } from 'react';
import type { JSX } from 'react';

import type { ConfirmDelete } from '@/lib/view-models/common.types';
import { Dialog } from '@/ui/components/dialog';
import { Notice } from '@/ui/components/notice';

import { errorSentence, usePostT } from './use-post-t';

/**
 * The question asked before a post or a comment is deleted. It says what goes with it; the
 * destructive action comes last and is busy while the delete is sent. A delete that was refused
 * says why inside the dialog, which stays open. A dialog that is closing keeps its question.
 */
export function DeleteDialog({ confirm }: { confirm: ConfirmDelete }): JSX.Element {
  const { t } = usePostT();
  const [kind, setKind] = useState(confirm?.kind ?? 'post');
  if (confirm !== null && confirm.kind !== kind) {
    setKind(confirm.kind);
  }
  const ofPost = kind === 'post';
  const cancel = (): void => {
    confirm?.onCancel();
  };
  return (
    <Dialog
      open={confirm !== null}
      onClose={cancel}
      size="sm"
      title={ofPost ? t('post:delete.title') : t('post:deleteComment.title')}
      body={ofPost ? t('post:delete.body') : t('post:deleteComment.body')}
      actions={[
        {
          label: t('common:cancel'),
          variant: 'quiet',
          onPress: cancel,
          testID: 'post.delete-cancel',
        },
        {
          label: t('post:delete.confirm'),
          variant: 'destructive',
          onPress: () => {
            confirm?.onConfirm();
          },
          busy: confirm?.status === 'sending',
          testID: 'post.delete-confirm',
        },
      ]}
      testID="post.delete-dialog"
    >
      {confirm?.status === 'error' ? (
        <Notice
          kind="error"
          text={errorSentence(confirm.errorCode, t)}
          testID="post.delete-error"
        />
      ) : null}
    </Dialog>
  );
}
