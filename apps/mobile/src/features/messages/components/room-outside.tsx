import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { Button } from '@/ui/components/button';
import { ChatPictureView } from '@/ui/components/chat-row';
import { Screen } from '@/ui/components/screen';
import { Tag } from '@/ui/components/tag';
import { Text } from '@/ui/components/text';
import { size, space } from '@/ui/tokens';

import type { RoomOutside } from '../view-models/room.types';

import { useInboxT } from './inbox-t';
import { wayOf } from './present-door';
import { presentRoomHead } from './present-room';
import { useMessagePanes } from './use-message-panes';

const BODY: ViewStyle = {
  alignItems: 'center',
  paddingVertical: space.x8,
  gap: space.x2,
};
// The tag stands beside the kind, and under it where the two have no room on one line.
const KIND: ViewStyle = {
  flexDirection: 'row',
  flexWrap: 'wrap',
  alignItems: 'center',
  justifyContent: 'center',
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

/**
 * A discussion as somebody sees it who is not in it: what it is about, that it is public, and the way in.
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
        <View style={KIND}>
          <Text role="caption" tone="secondary" align="center">
            {head.detail}
          </Text>
          <Tag
            variant="outline"
            label={t('messages:room.public')}
            said={t('messages:room.publicSaid')}
          />
        </View>
        {way.sentence === null ? null : (
          <View style={WORDS}>
            <Text role="body" align="center" testID="messages.outside-sentence">
              {way.sentence}
            </Text>
          </View>
        )}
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
              onPress={vm.onJoin}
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
