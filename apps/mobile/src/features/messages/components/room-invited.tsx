import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { Button } from '@/ui/components/button';
import { ChatPictureView } from '@/ui/components/chat-row';
import { Icon } from '@/ui/components/icon';
import { Screen } from '@/ui/components/screen';
import { Text } from '@/ui/components/text';
import { size, space } from '@/ui/tokens';

import type { RoomInvited } from '../view-models/room.types';

import { useInboxT } from './inbox-t';
import { countOf, whoOf } from './present-who';
import { useMessagePanes } from './use-message-panes';

const BODY: ViewStyle = { alignItems: 'center', paddingVertical: space.x8, gap: space.x2 };
const KIND: ViewStyle = { flexDirection: 'row', alignItems: 'center', gap: space.x1 };
const WORDS: ViewStyle = { maxWidth: size.emptyLine, marginTop: space.x4, gap: space.x2 };
const BUTTONS: ViewStyle = {
  flexDirection: 'row',
  flexWrap: 'wrap',
  justifyContent: 'center',
  gap: space.x3,
  marginTop: space.x4,
};

/** A private group before the yes: what it is called, who invites, how many are in it, and two answers. */
export function InvitedRoom({
  vm,
  stale,
  onBack,
  onRefresh,
}: {
  vm: RoomInvited;
  stale: boolean;
  onBack: (() => void) | null;
  onRefresh: () => void;
}): JSX.Element {
  const { t, locale } = useInboxT();
  const panes = useMessagePanes();
  const held = stale || vm.answering !== null;
  return (
    <Screen
      width={panes === null ? 'column' : 'full'}
      appBar={{ variant: 'screen', title: null, onBack, besidePane: panes !== null }}
      offline={stale}
      onRetry={onRefresh}
      testID="messages.thread-screen"
    >
      <View style={BODY} testID="messages.invited-room">
        <ChatPictureView picture={{ kind: 'group', name: vm.name ?? '' }} />
        <Text role="heading" heading={1} align="center" testID="messages.room-title">
          {vm.name ?? t('messages:row.group')}
        </Text>
        <View style={KIND}>
          <Icon name="lock" size="small" tone="secondary" />
          <Text role="caption" tone="secondary">
            {`${t('sealed:invited.group')} · ${t('sealed:invited.people', countOf(vm.people, locale))}`}
          </Text>
        </View>
        <View style={WORDS}>
          {vm.inviter === undefined ? null : (
            <Text role="body" align="center" testID="messages.invited-from">
              {t('sealed:invited.from', { who: whoOf(vm.inviter, t) })}
            </Text>
          )}
          {vm.letInBy === undefined ? null : (
            <Text role="body" align="center" testID="messages.invited-let-in">
              {t('sealed:invited.letInBy', { who: whoOf(vm.letInBy, t) })}
            </Text>
          )}
          {vm.isFull ? (
            <Text role="caption" tone="secondary" align="center" testID="messages.invited-means">
              {t('sealed:invited.full')}
            </Text>
          ) : null}
        </View>
        <View style={BUTTONS}>
          {vm.isFull || vm.onJoin === null ? null : (
            <Button
              variant="primary"
              label={t('sealed:invited.join')}
              busy={vm.answering === 'join'}
              disabled={held}
              onPress={vm.onJoin}
              testID="messages.invited-join"
            />
          )}
          <Button
            variant="secondary"
            label={t('sealed:invited.notNow')}
            busy={vm.answering === 'notNow'}
            disabled={held}
            onPress={vm.onNotNow}
            testID="messages.invited-not-now"
          />
        </View>
      </View>
    </Screen>
  );
}
