import type { DiscussionState, TFunction } from '@citizenrun/shared';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { Button } from '@/ui/components/button';
import { ChatPictureView } from '@/ui/components/chat-row';
import { Screen } from '@/ui/components/screen';
import { Text } from '@/ui/components/text';
import { size, space } from '@/ui/tokens';

import type { RoomOutside } from '../view-models/room.types';

import { useInboxT } from './inbox-t';
import { presentRoomHead } from './present-room';
import { useMessagePanes } from './use-message-panes';

const BODY: ViewStyle = {
  alignItems: 'center',
  paddingVertical: space.x8,
  gap: space.x2,
};
const WORDS: ViewStyle = { maxWidth: size.emptyLine, marginTop: space.x4, gap: space.x2 };
const BUTTONS: ViewStyle = {
  flexDirection: 'row',
  flexWrap: 'wrap',
  justifyContent: 'center',
  gap: space.x3,
  marginTop: space.x4,
};

type Way = { sentence: string; action: 'join' | 'rejoin' | 'again' | null };

/** What is said to somebody who is not in a discussion, and the one thing they can do. */
function wayOf(state: DiscussionState, justLeft: boolean, t: TFunction): Way {
  switch (state) {
    case 'none':
      return {
        sentence: justLeft ? t('messages:outside.justLeft') : t('messages:outside.none'),
        action: 'join',
      };
    case 'left':
      return {
        sentence: justLeft ? t('messages:outside.justLeft') : t('messages:outside.left'),
        action: 'rejoin',
      };
    case 'joined':
    case 'pending':
      return { sentence: t('messages:outside.pending'), action: null };
    case 'full':
      return { sentence: t('messages:outside.full'), action: 'again' };
    case 'chat_limit':
      return { sentence: t('messages:outside.limit'), action: null };
    case 'paused':
      return { sentence: t('messages:outside.paused'), action: 'again' };
    case 'closed':
      return { sentence: t('messages:outside.closed'), action: null };
    case 'unavailable':
      return { sentence: t('messages:outside.unavailable'), action: null };
  }
}

/**
 * A discussion as somebody sees it who is not in it: what it is about, who reads it, and the way in.
 * None of its messages is here.
 */
export function OutsideRoom({
  vm,
  stale,
  onBack,
  onRefresh,
}: {
  vm: RoomOutside;
  stale: boolean;
  onBack: (() => void) | null;
  onRefresh: () => void;
}): JSX.Element {
  const { t } = useInboxT();
  const panes = useMessagePanes();
  const head = presentRoomHead(vm, t);
  const way = wayOf(vm.state, vm.justLeft, t);
  const { action } = way;
  return (
    <Screen
      width={panes === null ? 'column' : 'full'}
      appBar={{ variant: 'screen', title: null, onBack, besidePane: panes !== null }}
      offline={stale}
      onRetry={onRefresh}
      testID="messages.thread-screen"
    >
      <View style={BODY} testID="messages.outside">
        <ChatPictureView picture={head.picture} />
        <Text role="heading" heading={1} align="center" testID="messages.room-title">
          {head.title}
        </Text>
        <Text role="caption" tone="secondary" align="center">
          {head.detail}
        </Text>
        <View style={WORDS}>
          <Text role="body" align="center" testID="messages.outside-sentence">
            {way.sentence}
          </Text>
          {action === 'join' || action === 'rejoin' ? (
            <Text role="caption" tone="secondary" align="center">
              {t('messages:outside.seen')}
            </Text>
          ) : null}
        </View>
        <View style={BUTTONS}>
          {action === null ? null : (
            <Button
              variant="primary"
              label={
                action === 'join'
                  ? t('messages:outside.join')
                  : action === 'rejoin'
                    ? t('messages:outside.rejoin')
                    : t('common:ui.retry')
              }
              onPress={action === 'again' && vm.state === 'paused' ? vm.onAskAgain : vm.onJoin}
              busy={vm.joining}
              testID="messages.join"
            />
          )}
          <Button
            variant="secondary"
            label={t('messages:room.record')}
            href={vm.recordHref}
            testID="messages.record"
          />
        </View>
      </View>
    </Screen>
  );
}
