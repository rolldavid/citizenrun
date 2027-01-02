import { MESSAGE_BODY_MAX_CODE_POINTS, formatInstant } from '@citizenrun/shared';
import type { TFunction } from '@citizenrun/shared';
import { useContext, useEffect, useState } from 'react';
import type { JSX } from 'react';

import type { ChatSeal } from '@/features/sealed';
import { NowOverrideContext, useNow } from '@/lib/now';

import type { RoomClosed, RoomMember } from '../view-models/room.types';

import { QuoteCard, SharedCard } from './attachment-card';
import { useInboxT } from './inbox-t';
import { ClosedBar, MessageBar } from './message-bar';
import { authorName, messageWords } from './present-room';
import { presentSharedItem } from './present-shared-item';
import { canBeAsked } from './present-question';
import { RoomQuestionBar } from './room-question';
import { SealedBar } from './sealed-bar';

const SECOND = 1_000;
const MINUTE = 60;

function closedText(
  reason: RoomClosed,
  until: string | null,
  kind: RoomMember['room']['kind'],
  { t, locale, zone }: { t: TFunction; locale: string; zone: string },
): string {
  switch (reason) {
    case 'suspended':
      return t('errors:account_suspended');
    case 'paused':
      return t('messages:closed.paused');
    case 'read_only':
      return t('messages:closed.readOnly');
    case 'archived':
      return kind === 'group' ? t('messages:closed.group') : t('messages:closed.discussion');
    case 'moved':
      return t('messages:closed.moved');
    case 'restricted':
      return until === null
        ? t('messages:closed.restricted')
        : t('messages:closed.restrictedUntil', {
            date: formatInstant(until, zone, locale, 'dateTime'),
          });
  }
}

/** Whole seconds until a time, counted down while it lies ahead; 0 from then on. */
function useSecondsUntil(at: string | null): number {
  const fixed = useContext(NowOverrideContext);
  const [clock, setNow] = useState(() => Date.now());
  const now = fixed?.getTime() ?? clock;
  const end = at === null ? 0 : Date.parse(at);
  const left = Math.max(0, Math.ceil((end - now) / SECOND));
  const runs = end > now;
  useEffect(() => {
    if (end === 0 || fixed !== null) return undefined;
    const tick = (): void => {
      setNow(Date.now());
    };
    const first = setTimeout(tick, 0);
    const timer = runs ? setInterval(tick, SECOND) : null;
    return () => {
      clearTimeout(first);
      if (timer !== null) clearInterval(timer);
    };
  }, [end, runs, fixed]);
  return left;
}

function clockText(seconds: number): string {
  return `${String(Math.floor(seconds / MINUTE))}:${String(seconds % MINUTE).padStart(2, '0')}`;
}

/** Why this device cannot write in a private group. Whoever leaves writes nothing more, from the press on. */
export function shutOf({ seal, leaving }: RoomMember): ChatSeal['shut'] {
  if (seal === undefined) return null;
  return seal.shut ?? (leaving ? { reason: 'leaving' } : null);
}

/** What stands at the foot of a room: the message bar, or why nothing can be written. */
export function RoomComposerBar({
  vm,
  zone,
  stale,
  readyFor,
  focusRequest,
}: {
  vm: RoomMember;
  zone: string;
  /** There is no connection: nothing can be answered. */
  stale: boolean;
  /** The room's name where its field takes the focus as it opens; null where it waits for a press. */
  readyFor: string | null;
  focusRequest: number;
}): JSX.Element {
  const { t, locale } = useInboxT();
  const { composer, room } = vm;
  const shut = shutOf(vm);
  const { closed } = composer;
  if (closed !== null) {
    return (
      <ClosedBar
        text={closedText(closed.reason, closed.until, room.kind, { t, locale, zone })}
        action={
          closed.reason === 'moved' && room.movedTo !== null
            ? {
                label: t('messages:room.discuss'),
                onPress: vm.onDiscuss,
                busy: vm.discussing,
                testID: 'messages.discuss',
              }
            : null
        }
        testID="messages.composer-closed"
      />
    );
  }
  if (shut !== null) return <SealedBar shut={shut} otherName={null} />;
  if (vm.question != null && !canBeAsked(vm.question)) {
    return <SealedBar shut={{ reason: 'unsure' }} otherName={null} />;
  }
  if (vm.question != null) return <RoomQuestionBar question={vm.question} stale={stale} />;
  return (
    <OpenBar
      key={composer.returned ?? 0}
      composer={composer}
      readyFor={readyFor}
      focusRequest={focusRequest}
    />
  );
}

/**
 * The bar of a room one may write in. It begins with what was typed and not sent, as that stands when
 * it is drawn: a room that rests and opens again draws another one.
 */
function OpenBar({
  composer,
  readyFor,
  focusRequest,
}: {
  composer: RoomMember['composer'];
  readyFor: string | null;
  focusRequest: number;
}): JSX.Element {
  const { t, locale } = useInboxT();
  const now = useNow();
  const wait = useSecondsUntil(composer.nextAt);
  const [draft] = useState(composer.readDraft);
  const { replyTo, sharing } = composer;
  const endReply = (): void => {
    composer.onReply(null);
  };
  return (
    <MessageBar
      draft={draft}
      onDraftChange={composer.onDraftChange}
      placeholder={t('messages:composer.placeholder')}
      takesFocus={readyFor !== null}
      most={MESSAGE_BODY_MAX_CODE_POINTS}
      attach={composer.attach}
      onAttach={composer.onAttach}
      attachment={composer.attachment}
      onRetryAttachment={composer.onRetryAttachment}
      onRemoveAttachment={composer.onRemoveAttachment}
      over={
        replyTo === null ? null : (
          <QuoteCard
            title={
              replyTo.own
                ? t('messages:room.replyingSelf')
                : t('messages:room.replying', { name: authorName(replyTo.author, t) })
            }
            text={messageWords(replyTo, t)}
            onRemove={endReply}
          />
        )
      }
      onEscape={replyTo === null ? null : endReply}
      focusRequest={focusRequest}
      wait={wait === 0 ? null : t('messages:room.wait', { time: clockText(wait) })}
      shared={
        sharing === null ? null : (
          <SharedCard
            item={presentSharedItem(sharing, null, t, { locale, now })}
            onRemove={composer.onRemoveAttachment}
          />
        )
      }
      dragging={composer.dragging}
      onSend={composer.onSend}
    />
  );
}
