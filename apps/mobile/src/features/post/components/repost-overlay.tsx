import { LIMITS } from '@citizenrun/shared';
import { useEffect, useRef, useState } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { TextInputInstance, ViewStyle } from 'react-native';

import { Dialog } from '@/ui/components/dialog';
import { useKept } from '@/ui/components/kept-text';
import { Notice } from '@/ui/components/notice';
import { TextField } from '@/ui/components/text-field';
import { showToast } from '@/ui/components/toast';
import { space } from '@/ui/tokens';

import type { RepostFlow, RepostTarget } from '../view-models/repost-flow.types';

import { errorSentence, usePostT } from './use-post-t';

export type RepostOverlayProps = { flow: RepostFlow };

/** How near its limit the line is before the field counts it. */
const COUNT_WITHIN = 20;

const BODY: ViewStyle = { gap: space.x3 };

const TEST_IDS = {
  dialog: 'post.repost-dialog',
  note: 'post.repost-note',
  error: 'post.repost-error',
  cancel: 'post.repost-cancel',
  confirm: 'post.repost-confirm',
} as const;

/** What tells one opening of the dialog from the next. */
function keyOf(target: RepostTarget | null): string | null {
  if (target === null) {
    return null;
  }
  return target.kind === 'post' ? `post:${target.postId}` : `office:${target.officeId}`;
}

/**
 * The one repost and office-share dialog and its done toast. The dialog asks before a post is
 * reposted or an office is shared with followers, and takes one optional line. The line is the
 * person's own words: it is held here while the dialog is open, starts empty each time the dialog
 * opens, and goes nowhere but to the confirm. A refusal says why inside the dialog, which keeps
 * the line. A finished repost says nothing: the post's control shows it. A shared office is said
 * once, in a toast.
 */
export function RepostOverlay({ flow }: RepostOverlayProps): JSX.Element {
  const { t } = usePostT();
  const { target, status, notice } = flow;
  const key = keyOf(target);
  const [note, setNote] = useKept('repost', () => '');
  // The kind last asked about: a dialog that is closing keeps its question.
  const [kind, setKind] = useState<RepostTarget['kind']>(target?.kind ?? 'post');
  const [shownKey, setShownKey] = useState(key);
  if (key !== shownKey) {
    setShownKey(key);
    if (target !== null) {
      setKind(target.kind);
      setNote('');
    }
  }

  // The words of the latest render, so the toast never says what an earlier render held.
  const done = useRef('');
  useEffect(() => {
    done.current = t('office:share.done');
  });
  // One toast for each new notice. A notice that stands at the first draw is not said again.
  const seq = notice?.seq ?? null;
  const said = useRef(seq);
  useEffect(() => {
    if (seq !== null && seq !== said.current) {
      showToast({ kind: 'success', text: done.current });
    }
    said.current = seq;
  }, [seq]);

  // The line takes the focus once the dialog stands. It asks for it here and not as it mounts, so
  // the dialog has first noted what opened it, and gives the focus back there when it closes.
  const field = useRef<TextInputInstance>(null);
  const open = target !== null;
  useEffect(() => {
    if (open) {
      field.current?.focus();
    }
  }, [open]);

  const ofPost = kind === 'post';
  const sending = status === 'sending';
  const confirm = (): void => {
    const line = note.trim();
    flow.onConfirm(line === '' ? null : line);
  };

  return (
    <Dialog
      open={open}
      onClose={flow.onClose}
      dismissible={!sending}
      size="sm"
      title={ofPost ? t('post:repost.title') : t('office:share.title')}
      actions={[
        {
          label: t('common:cancel'),
          variant: 'quiet',
          onPress: flow.onClose,
          disabled: sending,
          testID: TEST_IDS.cancel,
        },
        {
          label: ofPost ? t('post:repost.confirm') : t('office:share.confirm'),
          variant: 'primary',
          onPress: confirm,
          busy: sending,
          testID: TEST_IDS.confirm,
        },
      ]}
      testID={TEST_IDS.dialog}
    >
      <View style={BODY}>
        <TextField
          kind="multiline"
          label={t('post:repost.noteLabel')}
          value={note}
          onChangeText={setNote}
          maxLength={LIMITS.repostNoteChars}
          showCount={LIMITS.repostNoteChars - note.length <= COUNT_WITHIN}
          ref={field}
          testID={TEST_IDS.note}
        />
        {status === 'error' ? (
          <Notice kind="error" text={errorSentence(flow.errorCode, t)} testID={TEST_IDS.error} />
        ) : null}
      </View>
    </Dialog>
  );
}
