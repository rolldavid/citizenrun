import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { SafetyOverlays } from '@/features/safety';
import { Button } from '@/ui/components/button';
import { ChatPictureView } from '@/ui/components/chat-row';
import { Screen } from '@/ui/components/screen';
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
const WORDS: ViewStyle = { maxWidth: size.emptyLine, marginTop: space.x4, gap: space.x2 };
const BUTTONS: ViewStyle = {
  flexDirection: 'row',
  flexWrap: 'wrap',
  justifyContent: 'center',
  gap: space.x3,
  marginTop: space.x4,
};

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
        {vm.state === 'paused' ? null : (
          <View style={BUTTONS}>
            <Button
              variant="quiet"
              label={t('safety:report.title.discussion')}
              onPress={vm.onReport}
              testID="messages.report-discussion"
            />
          </View>
        )}
      </View>
      <SafetyOverlays report={vm.report} block={vm.block} />
    </Screen>
  );
}
