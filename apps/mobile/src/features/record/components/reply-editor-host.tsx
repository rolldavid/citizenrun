import { useState } from 'react';
import type { JSX } from 'react';

import { Dialog } from '@/ui/components/dialog';
import { ReplyEditor } from '@/ui/components/reply-editor';

import { REPLY_MAX_CHARS, REPLY_MAX_LINE_BREAKS } from '../view-models/constants';
import type { ReplyEditorState } from '../view-models/record-section.types';

import { errorSentence, useRecordWords } from './report-sheet-host';

/** The reply editor, and the dialog that confirms a removal. */
export const REPLY_EDITOR_TEST_ID = 'record.reply-editor';
export const REPLY_REMOVE_DIALOG_TEST_ID = 'record.reply-remove-dialog';

/** The code of a refusal that is about the text itself, shown under the field. */
const TEXT_REFUSED = 'text_not_allowed';

/**
 * The owner's reply editor, drawn once per section. It holds the text being written and nothing
 * else does: the text starts from the saved reply each time a topic is opened, and it is never
 * stored. Removing asks first, in a dialog that takes the editor's place while it is open. Nothing
 * is shown as saved before the server answers: the section draws the reply again from its answer.
 */
export function ReplyEditorHost({
  state,
  topicName,
  hasReply,
}: {
  state: ReplyEditorState | null;
  topicName: (issueId: string) => string;
  hasReply: boolean;
}): JSX.Element | null {
  const { t } = useRecordWords();
  const issueId = state?.issueId ?? null;
  const saved = state?.text ?? '';
  const [drawn, setDrawn] = useState(issueId);
  const [draft, setDraft] = useState(saved);
  const [confirming, setConfirming] = useState(false);
  if (drawn !== issueId) {
    setDrawn(issueId);
    setDraft(saved);
    setConfirming(false);
  }
  if (state === null || issueId === null) {
    return null;
  }

  const { errorCode } = state;
  const busy = state.status === 'saving' || state.status === 'removing';
  const keepEditing = (): void => {
    setConfirming(false);
  };

  return (
    <>
      <ReplyEditor
        open={!confirming}
        onClose={state.onClose}
        title={t('record:ui.reply.editorTitle', { topic: topicName(issueId) })}
        value={draft}
        onChange={setDraft}
        helper={t('record:ui.reply.helper')}
        max={REPLY_MAX_CHARS}
        maxLineBreaks={REPLY_MAX_LINE_BREAKS}
        fieldError={errorCode === TEXT_REFUSED ? errorSentence(errorCode, t) : null}
        error={
          errorCode === null || errorCode === TEXT_REFUSED ? null : errorSentence(errorCode, t)
        }
        saveLabel={t('common:save')}
        onSave={() => {
          state.onSave(draft);
        }}
        remove={
          hasReply
            ? {
                label: t('record:ui.reply.remove'),
                onPress: () => {
                  setConfirming(true);
                },
              }
            : null
        }
        busy={busy}
        testID={REPLY_EDITOR_TEST_ID}
      />
      <Dialog
        open={confirming}
        onClose={keepEditing}
        title={t('record:ui.reply.removeTitle')}
        body={t('record:ui.reply.removeBody')}
        actions={[
          {
            label: t('common:cancel'),
            variant: 'quiet',
            onPress: keepEditing,
            testID: `${REPLY_REMOVE_DIALOG_TEST_ID}-cancel`,
          },
          {
            label: t('record:ui.reply.remove'),
            variant: 'destructive',
            onPress: () => {
              setConfirming(false);
              state.onRemove();
            },
            testID: `${REPLY_REMOVE_DIALOG_TEST_ID}-confirm`,
          },
        ]}
        testID={REPLY_REMOVE_DIALOG_TEST_ID}
      />
    </>
  );
}
