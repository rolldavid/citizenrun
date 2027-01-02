import type { JSX } from 'react';

import type { NoSecret } from '@/lib/chats-passkey';
import { Dialog } from '@/ui/components/dialog';
import { Notice } from '@/ui/components/notice';

import { shownFileName } from '@/lib/private-files';

import { NoSecretNotice } from './no-secret-notice';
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
  busy = null,
  isFailed = false,
  cannot = null,
  hasUnsent = false,
  onClose,
  onKeep,
  onLeave,
}: {
  open: boolean;
  /** What they pressed. Another question than these two gives its own words. */
  before: 'signOut' | 'remove' | { label: string; body: string };
  /** Which of the two is under way; the other waits. */
  busy?: 'keep' | 'leave' | null;
  /** The last press did not go through; both can be pressed again. */
  isFailed?: boolean;
  /** The passkey that was used keeps no chats. */
  cannot?: NoSecret | null;
  /** A text that still waits to be sent goes with them. */
  hasUnsent?: boolean;
  onClose: () => void;
  /** Makes the passkey; the person stays signed in. */
  onKeep: () => void;
  /** What they had pressed goes on. */
  onLeave: () => void;
}): JSX.Element {
  const { t } = useSealedT();
  const words =
    before === 'signOut'
      ? { label: t('sealed:card.signOut') }
      : before === 'remove'
        ? { label: t('places:remove'), body: t('sealed:card.gone') }
        : before;
  return (
    <Dialog
      open={open}
      onClose={onClose}
      size="sm"
      title={t('unlock:keep')}
      {...('body' in words ? { body: words.body } : {})}
      dismissible={busy === null}
      actions={[
        {
          label: words.label,
          variant: 'quiet',
          onPress: onLeave,
          busy: busy === 'leave',
          disabled: busy === 'keep',
          testID: 'sealed.keep-leave',
        },
        // Nothing keeps them here: the other way out is to stay.
        cannot === 'cannotHere'
          ? {
              label: t('common:cancel'),
              variant: 'secondary',
              onPress: onClose,
              disabled: busy === 'leave',
              testID: 'sealed.keep-cancel',
            }
          : {
              label: t('unlock:keepThem'),
              variant: 'primary',
              onPress: onKeep,
              busy: busy === 'keep',
              disabled: busy === 'leave',
              testID: 'sealed.keep-chats',
            },
      ]}
      testID="sealed.keep-dialog"
    >
      {hasUnsent ? (
        <Notice kind="warning" text={t('places:unsent')} testID="sealed.keep-unsent" />
      ) : null}
      {isFailed ? (
        <Notice kind="error" text={t('errors:generic')} testID="sealed.keep-failed" />
      ) : null}
      <NoSecretNotice of={cannot} />
    </Dialog>
  );
}
