import type { JSX } from 'react';

import type { RecordSectionData } from '../view-models/record-section.types';

import { QuoteHistorySheet } from './quote-history-sheet';
import { topicNameIn } from './record-shown';
import { ReplyEditorHost } from './reply-editor-host';

/** The history of a topic's statements and the reply editor: each drawn once, and one open at a time. */
export function RecordSheets({ data }: { data: RecordSectionData }): JSX.Element {
  const { record, reply, quoteHistory, focus } = data;
  const editing = reply?.issueId ?? null;
  return (
    <>
      <QuoteHistorySheet
        history={quoteHistory}
        focusKey={focus?.param === 'quote' ? focus.value : null}
      />
      <ReplyEditorHost
        state={reply}
        topicName={(issueId) => topicNameIn(data, issueId)}
        hasReply={
          editing !== null &&
          record.topics.some((topic) => topic.issueId === editing && topic.reply !== null)
        }
      />
    </>
  );
}
