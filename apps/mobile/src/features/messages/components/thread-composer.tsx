import { MESSAGE_BODY_MAX_CODE_POINTS } from '@citizenrun/shared';
import { useState } from 'react';
import type { JSX, ReactElement } from 'react';

import { useNow } from '@/lib/now';
import { ComposerAttachment } from '@/ui/components/composer-attachment';
import { LazyComposer } from '@/ui/components/lazy-media-input';
import { SharedItemCard } from '@/ui/components/shared-item-card';

import type { ThreadReady } from '../view-models/thread.types';

import { useInboxT } from './inbox-t';
import { presentSharedItem } from './present-shared-item';
import { RequestFooter } from './request-footer';

type Composer = ThreadReady['composer'];

const TEST_ID = 'messages.composer-row';
const OPEN_PARTS = {
  field: 'messages.composer',
  send: 'messages.send',
  image: 'messages.attach',
} as const;
/** The line that says to wait for a reply is one a journey looks for. */
const WAIT_PARTS = { closed: 'messages.wait-error' } as const;

/** The composer where nothing can be written: one sentence that says why. */
function ClosedComposer({ composer }: { composer: Composer }): JSX.Element {
  const { t } = useInboxT();
  const reason = composer.closedReason;
  const closedText =
    reason === 'awaiting_reply'
      ? t('errors:awaiting_reply')
      : reason === 'dms_paused'
        ? (composer.pausedMessage ?? t('errors:dms_paused'))
        : reason === 'suspended'
          ? t('errors:account_suspended')
          : t('messages:thread.closed');
  return (
    <LazyComposer
      value=""
      onChangeText={() => undefined}
      onSend={() => undefined}
      placeholder={t('messages:composer.placeholder')}
      canSend={false}
      maxLength={MESSAGE_BODY_MAX_CODE_POINTS}
      closedText={closedText}
      testID={TEST_ID}
      {...(reason === 'awaiting_reply' ? { partTestIDs: WAIT_PARTS } : {})}
    />
  );
}

function always(): boolean {
  return true;
}

/**
 * The composer of an open thread. What is typed is held here, seeded once from the draft, and
 * handed to the view-model as it changes; a send clears it. Send waits for a photo that is still
 * uploading, and needs text, a ready photo or a shared item. It stays in use without a
 * connection: a message sent then is drawn and marked as not sent.
 */
function OpenComposer({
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
  const [value, setValue] = useState(composer.draft);
  // As the thread opened: a window that changes its width moves the focus nowhere.
  const [takes] = useState(readyFor !== null);
  const { attachment, sharing } = composer;

  const length = Array.from(value.trim()).length;
  const photoReady = attachment?.status === 'ready';
  const canSend =
    (attachment === null || photoReady) &&
    length <= MESSAGE_BODY_MAX_CODE_POINTS &&
    (length > 0 || photoReady || sharing !== null);

  let attached: ReactElement | null = null;
  if (attachment !== null) {
    attached = (
      <ComposerAttachment
        kind="photo"
        uri={attachment.previewUri}
        status={attachment.status}
        statusText={
          attachment.status === 'uploading'
            ? t('messages:attachment.uploading')
            : attachment.status === 'failed'
              ? t('messages:attachment.failed')
              : null
        }
        removeLabel={t('messages:attachment.remove')}
        onRemove={composer.onRemoveAttachment}
        testID="messages.attachment"
      />
    );
  } else if (sharing !== null) {
    attached = (
      <ComposerAttachment
        kind="shared"
        // The card in the composer shows what is sent and opens nothing.
        card={<SharedItemCard {...presentSharedItem(sharing, null, t, { locale, now })} />}
        removeLabel={t('messages:attachment.removeShared')}
        onRemove={composer.onRemoveAttachment}
        testID="messages.attachment"
      />
    );
  }

  return (
    <LazyComposer
      value={value}
      onChangeText={(text) => {
        setValue(text);
        composer.onDraftChange(text);
      }}
      onSend={() => {
        composer.onSend(value);
        setValue('');
        composer.onDraftChange('');
        onSent();
      }}
      placeholder={
        readyFor === null
          ? t('messages:composer.placeholder')
          : t('messages:composer.placeholderTo', { name: readyFor })
      }
      takeFocus={takes ? always : null}
      maxLength={MESSAGE_BODY_MAX_CODE_POINTS}
      canSend={canSend}
      {...(composer.canAttachPhoto ? { onPickImage: composer.onPickPhoto } : {})}
      attachment={attached}
      testID={TEST_ID}
      partTestIDs={OPEN_PARTS}
    />
  );
}

/**
 * What stands at the foot of a thread: the composer, the request's Accept and Decline, or the one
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
      return <OpenComposer composer={composer} readyFor={readyFor} onSent={onSent} />;
  }
}
