import { MESSAGE_BODY_MAX_CODE_POINTS } from '@citizenrun/shared';
import { useState } from 'react';
import type { JSX } from 'react';

import { useNow } from '@/lib/now';
import { ComposerAttachment } from '@/ui/components/composer-attachment';
import { SharedItemCard } from '@/ui/components/shared-item-card';

import type { ThreadReady } from '../view-models/thread.types';

import type { AttachKind } from './bar.types';
import { useInboxT } from './inbox-t';
import { ClosedBar, MessageBar } from './message-bar';
import { presentSharedItem } from './present-shared-item';
import { RequestFooter } from './request-footer';

type Composer = ThreadReady['composer'];

/** What a conversation of two takes besides words; a request takes nothing. */
const PHOTOS: readonly AttachKind[] = ['photo'];
const WORDS_ALONE: readonly AttachKind[] = [];

/** Why nothing can be written in a conversation of two. */
function ClosedComposer({ composer }: { composer: Composer }): JSX.Element {
  const { t } = useInboxT();
  const reason = composer.closedReason;
  const text =
    reason === 'awaiting_reply'
      ? t('errors:awaiting_reply')
      : reason === 'dms_paused'
        ? (composer.pausedMessage ?? t('errors:dms_paused'))
        : reason === 'suspended'
          ? t('errors:account_suspended')
          : t('messages:thread.closed');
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
  readyFor,
  onSent,
}: {
  composer: Composer;
  readyFor: string | null;
  onSent: () => void;
}): JSX.Element {
  const { t, locale } = useInboxT();
  const now = useNow();
  const [takesFocus] = useState(readyFor !== null);
  const { attachment, sharing } = composer;
  return (
    <MessageBar
      draft={composer.draft}
      onDraftChange={composer.onDraftChange}
      placeholder={
        readyFor === null
          ? t('messages:composer.placeholder')
          : t('messages:composer.placeholderTo', { name: readyFor })
      }
      takesFocus={takesFocus}
      most={MESSAGE_BODY_MAX_CODE_POINTS}
      attach={composer.canAttachPhoto ? PHOTOS : WORDS_ALONE}
      onAttach={composer.onPickPhoto}
      attachment={
        attachment === null
          ? null
          : {
              kind: 'photo',
              previewUri: attachment.previewUri,
              name: null,
              size: attachment.size,
              status: attachment.status,
              progress: attachment.progress,
            }
      }
      onRetryAttachment={composer.onRetryAttachment}
      onRemoveAttachment={composer.onRemoveAttachment}
      shared={
        sharing === null ? null : (
          <ComposerAttachment
            kind="shared"
            // The card in the bar shows what is sent and opens nothing.
            card={<SharedItemCard {...presentSharedItem(sharing, null, t, { locale, now })} />}
            removeLabel={t('messages:attachment.removeShared')}
            onRemove={composer.onRemoveAttachment}
            testID="messages.attachment"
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
 * What stands at the foot of a thread: the message bar, the request's Accept and Decline, or the one
 * sentence of a thread nothing can be written in.
 */
export function ThreadComposer({
  composer,
  stale,
  readyFor,
  onSent,
}: {
  composer: Composer;
  stale: boolean;
  /**
   * Whom the thread is with, where its field takes the focus as the thread opens; null where it waits
   * for a press.
   */
  readyFor: string | null;
  onSent: () => void;
}): JSX.Element {
  switch (composer.mode) {
    case 'request':
      return <RequestFooter composer={composer} stale={stale} />;
    case 'closed':
      return <ClosedComposer composer={composer} />;
    case 'open':
      return <OpenBar composer={composer} readyFor={readyFor} onSent={onSent} />;
  }
}
