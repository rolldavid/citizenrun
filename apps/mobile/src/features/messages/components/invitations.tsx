import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { userHref } from '@/lib/view-models/user-href';
import { Button } from '@/ui/components/button';
import { GroupLetters } from '@/ui/components/chat-row';
import { Icon } from '@/ui/components/icon';
import { Link } from '@/ui/components/link';
import { Notice } from '@/ui/components/notice';
import { Skeleton } from '@/ui/components/skeleton';
import { Text } from '@/ui/components/text';
import { elevationStyle } from '@/ui/elevation';
import { useTheme } from '@/ui/theme';
import { radius, space } from '@/ui/tokens';

import type { InvitationEntry, InvitationsViewModel } from '../view-models/inbox.types';

import { useInboxT } from './inbox-t';
import { chatTime } from './present-chat-row';
import type { RowCtx } from './present-chat-row';
import { countOf, whoOf } from './present-question';
import { useSheetToast } from './use-sheet-toast';

// The gap of the rows, also under the last one.
const LIST: ViewStyle = { gap: space.x2, paddingBottom: space.x2 };
const CARD: ViewStyle = {
  gap: space.x3,
  paddingVertical: space.x3,
  paddingHorizontal: space.rowPadding,
  borderRadius: radius.row,
};
const HEAD: ViewStyle = { flexDirection: 'row', alignItems: 'center', gap: space.x3 };
const WORDS: ViewStyle = { flex: 1, minWidth: 0 };
const ANSWERS: ViewStyle = { flexDirection: 'row', flexWrap: 'wrap', gap: space.x2 };
const KIND: ViewStyle = { flexDirection: 'row', alignItems: 'center', gap: space.x1 };
const AT = '@';

/**
 * One invitation: the group's name, who invites, who can read the group, and the two answers. It shows
 * no message of the group. How many are in it is told of a private group alone.
 */
function Invitation({
  invitation: { id, groupName, inviter, createdAt, seal },
  vm,
  ctx,
}: {
  invitation: InvitationEntry;
  vm: InvitationsViewModel;
  ctx: RowCtx;
}): JSX.Element {
  const theme = useTheme();
  const { t, locale } = useInboxT();
  const way = vm.answering?.id === id ? vm.answering.way : null;
  const held = vm.answering !== null;
  const name = inviter.name ?? AT + inviter.handle;
  return (
    <View
      style={[CARD, { backgroundColor: theme.color.surface }, elevationStyle(theme.name, 'raised')]}
      testID="messages.invitation"
    >
      <View style={HEAD}>
        <GroupLetters name={groupName} />
        <View style={WORDS}>
          <View style={KIND}>
            {seal === undefined ? null : <Icon name="lock" size="small" tone="secondary" />}
            <Text role="caption" tone="secondary" numberOfLines={1}>
              {seal === undefined
                ? t('messages:invitation.group', {
                    time: chatTime(createdAt, t, ctx),
                  })
                : t('sealed:invited.groupAt', {
                    time: chatTime(createdAt, t, ctx),
                  })}
            </Text>
          </View>
          <Text role="label" heading={2}>
            {groupName}
          </Text>
          <Link
            href={userHref(inviter)}
            line={{ role: 'caption' }}
            testID="messages.invitation-from"
          >
            {seal === undefined
              ? t('messages:invitation.from', { name })
              : t('sealed:invited.from', { who: whoOf(inviter, t) })}
          </Link>
        </View>
      </View>
      <Text role="caption" tone="secondary">
        {seal === undefined
          ? t('messages:invitation.audience')
          : `${t('sealed:invited.people', countOf(seal.people, locale))} · ${seal.isFull ? t('sealed:invited.full') : t('sealed:invited.newOnly')}`}
      </Text>
      <View style={ANSWERS}>
        {seal?.isFull === true ? null : (
          <Button
            variant="primary"
            label={seal === undefined ? t('messages:request.accept') : t('sealed:invited.join')}
            accessibilityLabel={
              seal === undefined
                ? t('messages:invitation.accept', { name: groupName })
                : t('sealed:invited.joinTo', { name: groupName })
            }
            busy={way === 'accept'}
            disabled={held && way !== 'accept'}
            onPress={() => {
              vm.onAccept(id);
            }}
            testID="messages.invitation-accept"
          />
        )}
        <Button
          variant="quiet"
          label={seal === undefined ? t('messages:request.decline') : t('sealed:invited.notNow')}
          accessibilityLabel={
            seal === undefined
              ? t('messages:invitation.decline', { name: groupName })
              : t('sealed:invited.notNowTo', { name: groupName })
          }
          busy={way === 'decline'}
          disabled={held && way !== 'decline'}
          onPress={() => {
            vm.onDecline(id);
          }}
          testID="messages.invitation-decline"
        />
      </View>
    </View>
  );
}

/** The invitations over the message requests; nothing where there are none. */
export function Invitations({
  vm,
  ctx,
}: {
  vm: InvitationsViewModel;
  ctx: RowCtx;
}): JSX.Element | null {
  const { t } = useInboxT();
  useSheetToast(vm.toast);
  if (vm.status === 'loading') return <Skeleton shape="row" />;
  if (vm.status === 'failed') {
    return (
      <Notice
        kind="error"
        text={t('messages:invitation.failed')}
        action={{
          label: t('common:ui.retry'),
          onPress: vm.onRetry,
          testID: 'messages.invitations-retry',
        }}
        testID="messages.invitations-failed"
      />
    );
  }
  if (vm.items.length === 0) return null;
  return (
    <View style={LIST} testID="messages.invitations">
      {vm.items.map((invitation) => (
        <Invitation key={invitation.id} invitation={invitation} vm={vm} ctx={ctx} />
      ))}
      {vm.more === null ? null : (
        <Button
          variant="quiet"
          label={t('messages:invitation.more')}
          busy={vm.more === 'loading'}
          onPress={vm.onMore}
          testID="messages.invitations-more"
        />
      )}
    </View>
  );
}
