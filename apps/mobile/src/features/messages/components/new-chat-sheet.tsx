import type { JSX, ReactNode } from 'react';
import { ScrollView, View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { Button } from '@/ui/components/button';
import { Icon } from '@/ui/components/icon';
import { ListRow } from '@/ui/components/list-row';
import { ROW_ROOM } from '@/ui/components/row-room';
import { Sheet } from '@/ui/components/sheet';
import { SheetHead } from '@/ui/components/sheet-head';
import { Text } from '@/ui/components/text';
import { useKeptForm } from '@/ui/components/use-kept-form';
import type { IconName } from '@/ui/icons';
import { useTheme } from '@/ui/theme';
import { radius, size, space } from '@/ui/tokens';

import type { NewChatViewModel } from '../view-models/new-chat.types';

import { ChosenFoot } from './chosen-foot';
import { useInboxT } from './inbox-t';
import { GroupNameField } from './name-field';
import { PeoplePicker } from './people-picker';
import { InvitedPerson } from './person-line';
import { useSheetToast } from './use-sheet-toast';

const FULL = ['full'] as const;
// A sheet fills its frame. A dialog has no height of its own: every step keeps the same room, so it
// does not change its size from one to the next, and gives way in a short window.
export const SHEET_BODY: ViewStyle = { flex: 1, minHeight: 0 };
export const DIALOG_BODY: ViewStyle = {
  height: size.listRowMin * 7,
  flexShrink: 1,
  minHeight: 0,
};
const MARK: ViewStyle = {
  width: size.target,
  height: size.target,
  alignItems: 'center',
  justifyContent: 'center',
};
const WAYS: ViewStyle = { ...ROW_ROOM.area, ...ROW_ROOM.content };
const NAME: ViewStyle = { gap: space.x4, paddingBottom: space.x4 };
const INVITED: ViewStyle = { gap: space.x2 };

/** What kind of chat a way leads to: a round mark for a person, and a square one for a room. */
function WayMark({ icon, round }: { icon: IconName; round: boolean }): JSX.Element {
  const theme = useTheme();
  return (
    <View
      style={[
        MARK,
        {
          borderRadius: round ? radius.full : radius.small,
          backgroundColor: theme.color.tintBlue,
        },
      ]}
    >
      <Icon name={icon} size="standard" tone="brand" />
    </View>
  );
}

/** The kinds of chats, each with how it begins. */
function Ways({ vm }: { vm: NewChatViewModel }): JSX.Element {
  const { t } = useInboxT();
  const paused = !vm.dmsOpen.enabled;
  return (
    <ScrollView showsVerticalScrollIndicator={false}>
      <View style={WAYS}>
        <ListRow
          leading={<WayMark icon="profile" round={true} />}
          title={t('messages:newChat.direct')}
          subtitle={
            <Text role="caption" tone="secondary">
              {paused
                ? (vm.dmsOpen.message ?? t('errors:dms_paused'))
                : t('messages:newChat.directBody')}
            </Text>
          }
          {...(paused ? {} : { onPress: vm.onDirect, trailing: { kind: 'chevron' } as const })}
          testID="messages.new-direct"
        />
        {vm.roomsOpen ? (
          <>
            <ListRow
              leading={<WayMark icon="people" round={false} />}
              title={t('messages:newChat.group')}
              subtitle={
                <Text role="caption" tone="secondary">
                  {t('messages:newChat.groupBody')}
                </Text>
              }
              onPress={vm.onGroup}
              trailing={{ kind: 'chevron' }}
              testID="messages.new-group"
            />
            <ListRow
              leading={<WayMark icon="map" round={false} />}
              title={t('messages:newChat.discussion')}
              subtitle={
                <Text role="caption" tone="secondary">
                  {t('messages:newChat.discussionBody')}
                </Text>
              }
              onPress={vm.onExplore}
              trailing={{ kind: 'chevron' }}
              testID="messages.new-discussion"
            />
          </>
        ) : null}
      </View>
    </ScrollView>
  );
}

/** The last step of a group: its name, and once more who will be asked. */
function NameStep({ vm }: { vm: NewChatViewModel }): JSX.Element {
  const { t } = useInboxT();
  return (
    <ScrollView
      contentContainerStyle={NAME}
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
    >
      <GroupNameField
        value={vm.name}
        error={vm.nameError}
        onChange={vm.onName}
        onSubmit={vm.onCreate}
      />
      <View style={INVITED}>
        <Text role="label" heading={3}>
          {t('messages:newChat.invited')}
        </Text>
        {vm.chosen.entries.map((entry) => (
          <InvitedPerson key={entry.user.id} user={entry.user} />
        ))}
      </View>
      <Text role="caption" tone="secondary">
        {t('messages:newChat.note')}
      </Text>
    </ScrollView>
  );
}

/**
 * New chat: a full sheet on a phone, a dialog on a wider screen. First which kind of chat, then whom
 * to write to, or whom to invite and what the group is called. "Send in a message" opens it at the
 * people at once.
 */
export function NewChatSheet({ vm }: { vm: NewChatViewModel }): JSX.Element {
  const { t } = useInboxT();
  const isSheet = useKeptForm(vm.open);
  useSheetToast(vm.toast);

  const titles = {
    choice: t('messages:new'),
    direct: vm.sharing ? t('messages:share.title') : t('messages:newChat.direct'),
    people: t('messages:newChat.people'),
    name: t('messages:newChat.group'),
  } as const;

  const body = (): ReactNode => {
    switch (vm.step) {
      case 'choice':
        return <Ways vm={vm} />;
      case 'direct':
        return <PeoplePicker people={vm.people} onPick={vm.onPick} />;
      case 'people':
        return <PeoplePicker people={vm.people} chosen={vm.chosen} />;
      case 'name':
        return <NameStep vm={vm} />;
    }
  };
  const footer =
    vm.step === 'people' ? (
      <ChosenFoot
        chosen={vm.chosen}
        label={t('messages:newChat.next')}
        busy={false}
        onGo={vm.onNext}
        testID="messages.new-next"
      />
    ) : vm.step === 'name' ? (
      <Button
        variant="primary"
        size="lg"
        fullWidth={true}
        label={t('messages:newChat.create')}
        busy={vm.creating}
        onPress={vm.onCreate}
        testID="messages.new-create"
      />
    ) : null;

  return (
    <Sheet
      open={vm.open}
      onClose={vm.onClose}
      detents={FULL}
      label={titles[vm.step]}
      dismissible={!vm.creating}
      footer={footer}
      testID="messages.new-chat"
    >
      <SheetHead
        title={titles[vm.step]}
        takesFocus={vm.onBack !== null && vm.step !== 'name'}
        onBack={vm.onBack}
        onClose={vm.onClose}
        testID="messages.new-chat"
      />
      <View style={isSheet ? SHEET_BODY : DIALOG_BODY} testID="messages.new-body">
        {body()}
      </View>
    </Sheet>
  );
}
