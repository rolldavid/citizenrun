import { useState } from 'react';
import type { JSX, ReactElement, ReactNode } from 'react';
import { ScrollView, View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { SEALED } from '@/lib/private-chats';
import { Button } from '@/ui/components/button';
import { EmptyState } from '@/ui/components/empty-state';
import { Icon } from '@/ui/components/icon';
import type { IconProps } from '@/ui/components/icon';
import { List } from '@/ui/components/list';
import { ListRow } from '@/ui/components/list-row';
import { ROW_ROOM } from '@/ui/components/row-room';
import { SearchField } from '@/ui/components/search-field';
import { Sheet } from '@/ui/components/sheet';
import { SheetHead } from '@/ui/components/sheet-head';
import { Skeleton } from '@/ui/components/skeleton';
import { Text } from '@/ui/components/text';
import { useKeptForm } from '@/ui/components/use-kept-form';
import { size, space } from '@/ui/tokens';

import type { GroupPerson, GroupViewModel } from '../view-models/group.types';

import { ChosenFoot } from './chosen-foot';
import { findMembers } from './find-members';
import { useInboxT } from './inbox-t';
import { GroupNameField } from './name-field';
import { DIALOG_BODY, SHEET_BODY } from './new-chat-sheet';
import { PeoplePicker } from './people-picker';
import { PersonLine, personFace, personWords } from './person-line';
import { useSheetToast } from './use-sheet-toast';

const FULL = ['full'] as const;
const WAITING = [0, 1, 2, 3] as const;
const AT = '@';
const ROWS: ViewStyle = { ...ROW_ROOM.area, ...ROW_ROOM.content, paddingBottom: space.x4 };
// An action's icon stands where the faces under it do, so all words start on one line.
const MARK: ViewStyle = { width: size.avatar.sm, alignItems: 'center' };
const WHY: ViewStyle = { paddingBottom: space.x3 };
const PART: ViewStyle = { paddingTop: space.x4 };
const FILL: ViewStyle = { flex: 1, minHeight: 0 };
const MANY: ViewStyle = { ...FILL, ...ROW_ROOM.area, marginTop: space.x3 };
const BESIDE: ViewStyle = { paddingHorizontal: ROW_ROOM.content.paddingHorizontal };
const STEP: ViewStyle = { gap: space.x4, paddingBottom: space.x4 };
const ANSWERS: ViewStyle = { gap: space.x2 };

function calledOf(person: GroupPerson | null): string {
  const user = person?.user ?? null;
  return user === null ? '' : (user.name ?? AT + user.handle);
}

/** What somebody does in the group, and whether it is the viewer. */
function useNote(): (person: GroupPerson) => string | null {
  const { t } = useInboxT();
  return ({ role, isViewer, isLeaving, isJoining, isDeclined }) => {
    const parts = [
      isViewer ? t('messages:row.you') : null,
      role === 'owner' ? t('messages:members.owner') : null,
      role === 'admin' ? t('messages:members.admin') : null,
      isLeaving === true ? t('sealed:group.wantsToLeave') : null,
      isDeclined === true
        ? t('sealed:group.notIn')
        : isJoining === true
          ? t('sealed:shut.joining')
          : null,
    ].filter((part) => part !== null);
    return parts.length === 0 ? null : parts.join(' · ');
  };
}

/** Somebody in the group. A press opens what can be done, or the person's own page. */
function Member({ person, vm }: { person: GroupPerson; vm: GroupViewModel }): JSX.Element {
  const { t } = useInboxT();
  const note = useNote()(person);
  const opens =
    person.user !== null || person.can.remove || person.can.setRole || person.asks !== undefined;
  if (!opens || (vm.step === 'successor' && !person.can.makeOwner)) {
    return <PersonLine user={person.user} note={note} testID="messages.member-line" />;
  }
  const { name, under } = personWords(person.user, note, t);
  return (
    <ListRow
      leading={personFace(person.user)}
      title={name}
      titleLines={1}
      subtitle={under === '' ? null : under}
      trailing={{ kind: 'chevron' }}
      onPress={() => {
        vm.onPerson(person.ref);
      }}
      testID="messages.member"
    />
  );
}

function Mark({ icon }: { icon: IconProps['name'] }): JSX.Element {
  return (
    <View style={MARK}>
      <Icon name={icon} size="standard" tone="brand" />
    </View>
  );
}

function Members({ vm }: { vm: GroupViewModel }): JSX.Element {
  const { t } = useInboxT();
  const choosing = vm.step === 'successor';
  const people = choosing ? vm.people.filter(({ can }) => can.makeOwner) : vm.people;
  if (vm.status === 'failed') {
    return (
      <EmptyState
        kind="error"
        art="none"
        title={t('common:states.errorTitle')}
        body={t('messages:members.failed')}
        action={{
          label: t('common:ui.retry'),
          onPress: vm.onRetry,
          testID: 'messages.members-retry',
        }}
      />
    );
  }
  const top = choosing ? (
    <View style={WHY}>
      <Text role="body" tone="secondary">
        {t('messages:members.successorBody')}
      </Text>
    </View>
  ) : vm.runs ? (
    <>
      <ListRow
        leading={<Mark icon="plus" />}
        title={t('messages:newChat.people')}
        onPress={vm.onInvite}
        trailing={{ kind: 'chevron' }}
        testID="messages.group-invite"
      />
      <ListRow
        leading={<Mark icon="edit" />}
        title={t('messages:members.rename')}
        onPress={vm.onRename}
        trailing={{ kind: 'chevron' }}
        testID="messages.group-rename"
      />
    </>
  ) : null;
  const invited = choosing || vm.invited.length === 0 ? null : <Invited vm={vm} />;
  if (vm.status === 'ready' && people.length > SEALED.searchFrom) {
    return <ManyMembers vm={vm} people={people} top={top} end={invited} />;
  }
  return (
    <ScrollView showsVerticalScrollIndicator={false}>
      <View style={ROWS}>
        {top}
        {choosing && vm.status === 'ready' && people.length === 0 ? (
          <Text role="body">{t('messages:members.successorNone')}</Text>
        ) : null}
        {vm.status === 'loading'
          ? WAITING.map((row) => <Skeleton key={row} shape="row" />)
          : people.map((person) => <Member key={person.ref} person={person} vm={vm} />)}
        {invited}
      </View>
    </ScrollView>
  );
}

/** Who was invited and has not answered yet. */
function Invited({ vm }: { vm: GroupViewModel }): JSX.Element {
  const { t } = useInboxT();
  return (
    <View style={PART}>
      <Text role="label" heading={3}>
        {t('messages:newChat.invited')}
      </Text>
      {vm.invited.map(({ id, user }) => (
        <PersonLine key={id} user={user} testID="messages.sent-invitation">
          <Button
            variant="quiet"
            size="sm"
            label={t('messages:members.takeBack')}
            accessibilityLabel={t('messages:members.takeBackFrom', {
              name: user === null ? t('messages:members.hidden') : (user.name ?? user.handle),
            })}
            disabled={vm.busy}
            onPress={() => {
              vm.onTakeBack(id);
            }}
            testID="messages.take-back"
          />
        </PersonLine>
      ))}
    </View>
  );
}

/** The members of a large group: found by name, and drawn as they come into view. */
function ManyMembers({
  vm,
  people,
  top,
  end,
}: {
  vm: GroupViewModel;
  people: readonly GroupPerson[];
  top: ReactElement | null;
  end: ReactElement | null;
}): JSX.Element {
  const { t } = useInboxT();
  const [text, setText] = useState('');
  const found = findMembers(people, text);
  const isSearching = text.trim() !== '';
  const beside = (part: ReactElement | null): ReactElement | null =>
    part === null || isSearching ? null : <View style={ROW_ROOM.content}>{part}</View>;
  return (
    <View style={FILL}>
      <SearchField
        label={t('sealed:group.search')}
        placeholder={t('sealed:group.search')}
        value={text}
        onChangeText={setText}
        testID="messages.members-search"
      />
      <View style={MANY}>
        <List<GroupPerson>
          items={found}
          renderItem={(person) => (
            <View style={BESIDE}>
              <Member person={person} vm={vm} />
            </View>
          )}
          keyOf={({ ref }) => ref}
          inset={ROW_ROOM.content.paddingHorizontal}
          status={found.length === 0 ? 'ready' : 'end'}
          header={beside(top)}
          end={beside(end)}
          empty={
            <View style={ROW_ROOM.content}>
              <Text role="caption" tone="secondary" testID="messages.members-none">
                {t('sealed:group.nobody')}
              </Text>
            </View>
          }
          testID="messages.members-list"
        />
      </View>
    </View>
  );
}

/** What can be done about one member. */
function Person({ vm, person }: { vm: GroupViewModel; person: GroupPerson }): JSX.Element {
  const { t } = useInboxT();
  const note = useNote()(person);
  const isAdmin = person.role === 'admin';
  return (
    <ScrollView showsVerticalScrollIndicator={false}>
      <View style={ROWS}>
        <PersonLine user={person.user} note={note} />
        {vm.onAnswer === undefined ? null : (
          <ListRow
            title={person.isDeclined === true ? t('sealed:ask.letIn') : t('sealed:ask.answer')}
            onPress={vm.onAnswer}
            testID="messages.member-answer"
          />
        )}
        {person.user === null ? null : (
          <ListRow
            title={t('messages:members.profile')}
            onPress={vm.onProfile}
            trailing={{ kind: 'chevron' }}
            testID="messages.member-profile"
          />
        )}
        {person.can.setRole ? (
          <ListRow
            title={isAdmin ? t('messages:members.endAdmin') : t('messages:members.makeAdmin')}
            subtitle={
              isAdmin ? null : (
                <Text role="caption" tone="secondary">
                  {t('messages:members.makeAdminBody')}
                </Text>
              )
            }
            {...(vm.busy
              ? {}
              : {
                  onPress: () => {
                    vm.onSetAdmin(!isAdmin);
                  },
                })}
            testID="messages.member-admin"
          />
        ) : null}
        {person.can.makeOwner ? (
          <ListRow
            title={t('messages:members.makeOwner')}
            onPress={() => {
              vm.onAsk('owner');
            }}
            testID="messages.member-owner"
          />
        ) : null}
        {vm.onReport === undefined || person.user === null || person.isViewer ? null : (
          <ListRow
            title={t('sealed:report.report')}
            onPress={vm.onReport}
            testID="messages.member-report"
          />
        )}
        {person.can.remove ? (
          <ListRow
            title={t('messages:members.remove')}
            destructive={true}
            onPress={() => {
              vm.onAsk('remove');
            }}
            testID="messages.member-remove"
          />
        ) : null}
      </View>
    </ScrollView>
  );
}

/** The question before something that cannot be taken back by who asks it. Going back comes first. */
function Question({ vm, name }: { vm: GroupViewModel; name: string }): JSX.Element {
  const { t } = useInboxT();
  const words = {
    remove: [
      vm.isSealed === true ? t('sealed:ask.goesMeans') : t('messages:members.removeBody'),
      t('messages:members.removeConfirm'),
    ],
    owner: [t('messages:members.ownerBody'), t('messages:members.makeOwner')],
    handOver: [t('messages:members.handOverBody', { name }), t('sealed:group.leave')],
  } as const;
  const [body, confirm] = words[vm.question ?? 'remove'];
  return (
    <View style={STEP}>
      <Text role="body">{body}</Text>
      <View style={ANSWERS}>
        <Button
          variant="secondary"
          size="lg"
          fullWidth={true}
          label={vm.question === 'handOver' ? t('messages:leave.stay') : t('common:cancel')}
          disabled={vm.busy}
          onPress={vm.onBack ?? vm.onClose}
          testID="messages.group-stay"
        />
        <Button
          variant={vm.question === 'owner' ? 'primary' : 'destructive'}
          size="lg"
          fullWidth={true}
          label={confirm}
          busy={vm.busy}
          onPress={vm.onConfirm}
          testID="messages.group-confirm"
        />
      </View>
    </View>
  );
}

/**
 * The sheet of a group: who is in it, and for those who run it whom to invite, its name, and what may
 * be done about each member. An owner who leaves chooses here who takes the group over. Everything
 * stands in this one sheet, a step at a time: no menu and no dialog opens over it.
 */
export function GroupSheet({ vm }: { vm: GroupViewModel }): JSX.Element {
  const { t } = useInboxT();
  const isSheet = useKeptForm(vm.open);
  useSheetToast(vm.toast);
  const name = calledOf(vm.person) || t('messages:members.hidden');

  const question = {
    remove: t('messages:members.removeTitle', { name }),
    owner: t('messages:members.ownerTitle', { name }),
    handOver: t('messages:members.handOverTitle'),
  } as const;
  const titles = {
    members: t('messages:members.title'),
    successor: t('messages:members.successor'),
    person: t('messages:members.person'),
    confirm: question[vm.question ?? 'remove'],
    invite: t('messages:newChat.people'),
    name: t('messages:members.rename'),
  } as const;

  const body = (): ReactNode => {
    switch (vm.step) {
      case 'members':
      case 'successor':
        return <Members vm={vm} />;
      case 'person':
        return vm.person === null ? null : <Person vm={vm} person={vm.person} />;
      case 'confirm':
        return <Question vm={vm} name={name} />;
      case 'invite':
        return <PeoplePicker people={vm.search} chosen={vm.chosen} />;
      case 'name':
        return (
          <GroupNameField
            value={vm.name}
            error={vm.nameError}
            onChange={vm.onName}
            onSubmit={vm.onSaveName}
          />
        );
    }
  };
  const footer =
    vm.step === 'invite' ? (
      <ChosenFoot
        chosen={vm.chosen}
        label={t('messages:members.invite')}
        busy={vm.busy}
        onGo={vm.onSendInvitations}
        testID="messages.group-send"
      />
    ) : vm.step === 'name' ? (
      <Button
        variant="primary"
        size="lg"
        fullWidth={true}
        label={t('common:save')}
        busy={vm.busy}
        onPress={vm.onSaveName}
        testID="messages.group-save"
      />
    ) : null;

  return (
    <Sheet
      open={vm.open}
      onClose={vm.onClose}
      detents={FULL}
      label={titles[vm.step]}
      dismissible={!vm.busy}
      footer={footer}
      testID="messages.group"
    >
      <SheetHead
        title={titles[vm.step]}
        takesFocus={vm.onBack !== null && vm.step !== 'name'}
        onBack={vm.onBack}
        onClose={vm.step === 'confirm' ? null : vm.onClose}
        closeLabel={vm.step === 'members' ? t('common:done') : t('common:cancel')}
        testID="messages.group"
      />
      <View style={isSheet ? SHEET_BODY : DIALOG_BODY} testID="messages.group-body">
        {body()}
      </View>
    </Sheet>
  );
}
