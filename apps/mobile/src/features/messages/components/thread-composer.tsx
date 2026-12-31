import { MESSAGE_BODY_MAX_CODE_POINTS } from '@citizenrun/shared';
import { useState } from 'react';
import type { JSX } from 'react';

import type { ChatSeal } from '@/features/sealed';
import { useNow } from '@/lib/now';

import type { ChatAttachmentKind, ThreadReady } from '../view-models/thread.types';

import { SharedCard } from './attachment-card';
import { useInboxT } from './inbox-t';
import { ClosedBar, MessageBar } from './message-bar';
import { presentSharedItem } from './present-shared-item';
import { SealedBar } from './sealed-bar';
import { SealedRequest } from './sealed-request';

type Composer = ThreadReady['composer'];

/** What a conversation of two takes besides words; a request takes nothing. */
const ANY_KIND: readonly ChatAttachmentKind[] = ['photo', 'video', 'file'];
const WORDS_ALONE: readonly ChatAttachmentKind[] = [];

/** Why nothing can be written in a conversation of two. */
function ClosedComposer({
  composer,
  hasMessages,
}: {
  composer: Composer;
  hasMessages: boolean;
}): JSX.Element {
  const { t } = useInboxT();
  const reason = composer.closedReason;
  const text =
    reason === 'awaiting_reply'
      ? t('errors:awaiting_reply')
      : reason === 'dms_paused'
        ? (composer.pausedMessage ?? t('errors:dms_paused'))
        : reason === 'suspended'
          ? t('errors:account_suspended')
          : reason === 'not_allowed'
            ? t('messages:thread.closed')
            : hasMessages
              ? t('messages:thread.onlyRead')
              : t('messages:thread.unavailable');
  return (
    <ClosedBar
      text={text}
      // The line that says to wait for a reply is one a journey looks for.
      testID={reason === 'awaiting_reply' ? 'messages.wait-error' : 'messages.composer-closed'}
    />
  );
}

/**
 * The bar of an open thread. The draft seeds it once and hears what is typed. It stays in use
 * without a connection: a message sent then is drawn and marked as not sent.
 */
function OpenBar({
  composer,
  isFirst,
  readyFor,
  onSent,
}: {
  composer: Composer;
  isFirst: boolean;
  readyFor: string | null;
  onSent: () => void;
}): JSX.Element {
  const { t, locale } = useInboxT();
  const now = useNow();
  const [takesFocus] = useState(readyFor !== null);
  const [draft] = useState(composer.readDraft);
  const { sharing } = composer;
  return (
    <MessageBar
      draft={draft}
      onDraftChange={composer.onDraftChange}
      placeholder={
        readyFor === null
          ? t('messages:composer.placeholder')
          : t('messages:composer.placeholderTo', { name: readyFor })
      }
      takesFocus={takesFocus}
      isFirst={isFirst}
      most={MESSAGE_BODY_MAX_CODE_POINTS}
      attach={composer.canAttach ? ANY_KIND : WORDS_ALONE}
      onAttach={composer.onAttach}
      attachment={composer.attachment}
      onRetryAttachment={composer.onRetryAttachment}
      onRemoveAttachment={composer.onRemoveAttachment}
      shared={
        sharing === null ? null : (
          <SharedCard
            item={presentSharedItem(sharing, null, t, { locale, now })}
            onRemove={composer.onRemoveAttachment}
          />
        )
      }
      dragging={composer.dragging}
      onSend={(text) => {
        composer.onSend(text);
        onSent();
      }}
    />
  );
}

/**
 * What stands at the foot of a thread: the message bar, the answers to a request, or the one sentence
 * of a thread nothing can be written in. Only a private chat has the first two: between two people the
 * app takes no ordinary words, whatever a view-model or the server says.
 */
export function ThreadComposer({
  composer,
  seal,
  hasMessages,
  onBlock,
  otherName,
  isFirst,
  stale,
  readyFor,
  onSent,
}: {
  composer: Composer;
  /** What a private chat adds; null where there is none. */
  seal: ChatSeal | null;
  /** Whether there is something to read here. */
  hasMessages: boolean;
  onBlock: () => void;
  otherName: string;
  /** The two have no conversation yet. */
  isFirst: boolean;
  stale: boolean;
  /**
   * Whom the thread is with, where its field takes the focus as the thread opens; null where it waits
   * for a press.
   */
  readyFor: string | null;
  onSent: () => void;
}): JSX.Element {
  if (seal?.shut != null) {
    return <SealedBar shut={seal.shut} otherName={otherName} />;
  }
  if (seal === null || composer.mode === 'closed') {
    return <ClosedComposer composer={composer} hasMessages={hasMessages} />;
  }
  switch (composer.mode) {
    case 'request':
      return (
        <SealedRequest
          composer={composer}
          otherName={otherName}
          stale={stale}
          onBlock={onBlock}
          onReport={seal.onReport}
        />
      );
    case 'open':
      return (
        <OpenBar
          // Words that could not be taken stand in it again.
          key={composer.returned ?? 0}
          composer={composer}
          isFirst={isFirst}
          readyFor={readyFor}
          onSent={onSent}
        />
      );
  }
}
