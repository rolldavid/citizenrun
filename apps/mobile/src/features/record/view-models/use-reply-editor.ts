import type { ErrorCode, RecordTopic } from '@citizenrun/shared';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { useDeletePersonReplyMutation, usePutPersonReplyMutation } from '../data/replies';
import type { ReplyAnswer } from '../data/replies';
import { useRubricQuery } from '../data/rubric';

import { normaliseReplyText, otherTopics, replyTextProblem } from './record-section.build';
import type { ReplyEditorState } from './record-section.types';

type EditorState = {
  issueId: string | null;
  status: ReplyEditorState['status'];
  errorCode: ErrorCode | null;
};

const CLOSED: EditorState = { issueId: null, status: 'idle', errorCode: null };
const NO_TOPICS: ReplyEditorState['otherTopics'] = [];

/**
 * The claimed owner's reply editor (E-REC-09, E-REC-10). null when `enabled` is false. Saving and
 * removing are never optimistic: the editor closes and `refetch` reads the record again once the
 * answer arrives. The draft is the visual host's; nothing about the text is logged, stored or put in
 * a query key.
 */
export function useReplyEditor(input: {
  personId: string | null;
  enabled: boolean;
  topics: readonly RecordTopic[];
  refetch: () => void;
}): ReplyEditorState | null {
  const { personId, enabled, topics } = input;
  const put = usePutPersonReplyMutation();
  const remove = useDeletePersonReplyMutation();
  const rubricQuery = useRubricQuery(enabled);
  const [state, setState] = useState<EditorState>(CLOSED);

  // Read at call time, so the callbacks stay one function across renders.
  const latest = useRef({ state, personId, refetch: input.refetch });
  useEffect(() => {
    latest.current = { state, personId, refetch: input.refetch };
  });
  // One save or removal in flight at a time.
  const busy = useRef(false);

  const settle = useCallback(
    (issueId: string, pending: 'saving' | 'removing', answer: ReplyAnswer) => {
      busy.current = false;
      if (answer.ok) {
        latest.current.refetch();
      }
      const next: EditorState = answer.ok
        ? CLOSED
        : { issueId, status: 'error', errorCode: answer.code };
      // An editor closed or opened on another topic meanwhile keeps its own state.
      setState((current) =>
        current.issueId === issueId && current.status === pending ? next : current,
      );
    },
    [],
  );

  const onOpen = useCallback((issueId: string) => {
    setState({ issueId, status: 'idle', errorCode: null });
  }, []);

  const onClose = useCallback(() => {
    setState((current) => (current === CLOSED ? current : CLOSED));
  }, []);

  const onSave = useCallback(
    (text: string) => {
      const { state: current, personId: id } = latest.current;
      const issueId = current.issueId;
      if (
        id === null ||
        issueId === null ||
        busy.current ||
        current.status === 'saving' ||
        current.status === 'removing' ||
        replyTextProblem(text) !== null
      ) {
        return;
      }
      busy.current = true;
      setState({ issueId, status: 'saving', errorCode: null });
      void put({ id, issueId, text: normaliseReplyText(text) }).then((answer) => {
        settle(issueId, 'saving', answer);
      });
    },
    [put, settle],
  );

  const onRemove = useCallback(() => {
    const { state: current, personId: id } = latest.current;
    const issueId = current.issueId;
    if (
      id === null ||
      issueId === null ||
      busy.current ||
      current.status === 'saving' ||
      current.status === 'removing'
    ) {
      return;
    }
    busy.current = true;
    setState({ issueId, status: 'removing', errorCode: null });
    void remove({ id, issueId }).then((answer) => {
      settle(issueId, 'removing', answer);
    });
  }, [remove, settle]);

  const rubric = enabled ? rubricQuery.data : undefined;
  const others = useMemo(
    () => (rubric === undefined ? NO_TOPICS : otherTopics(rubric, topics)),
    [rubric, topics],
  );
  const openIssue = state.issueId;
  const text = useMemo(
    () =>
      openIssue === null
        ? ''
        : (topics.find((topic) => topic.issueId === openIssue)?.reply?.text ?? ''),
    [openIssue, topics],
  );

  const editor = useMemo<ReplyEditorState>(
    () => ({
      issueId: state.issueId,
      text,
      status: state.status,
      errorCode: state.errorCode,
      otherTopics: others,
      onOpen,
      onSave,
      onRemove,
      onClose,
    }),
    [state, text, others, onOpen, onSave, onRemove, onClose],
  );
  return enabled ? editor : null;
}
