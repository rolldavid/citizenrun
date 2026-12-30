import type { UserSummary } from '@citizenrun/shared';
import type { JSX, ReactNode } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { Avatar } from '@/ui/components/avatar';
import { Text } from '@/ui/components/text';
import { size, space } from '@/ui/tokens';

import { useInboxT } from './inbox-t';

const AT = '@';
const LINE: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  gap: space.x3,
  minHeight: size.listRowMin,
};
const WORDS: ViewStyle = { flex: 1, minWidth: 0 };

type Words = { name: string; under: string };

/** What a line says of somebody: the name, and under it the handle and their part in the group. */
export function personWords(
  user: UserSummary | null,
  note: string | null,
  t: ReturnType<typeof useInboxT>['t'],
): Words {
  return {
    name: user === null ? t('messages:members.hidden') : (user.name ?? AT + user.handle),
    under: [user?.name == null ? null : AT + user.handle, note]
      .filter((part) => part !== null)
      .join(' · '),
  };
}

/**
 * The photo of somebody of a group, or their initials; nothing is said of it. C-ListRow looks for the
 * avatar itself to keep the letters out of its name, so this is a function and no component.
 */
export function personFace(user: UserSummary | null): JSX.Element {
  return (
    <Avatar
      size="sm"
      image={user?.avatar == null ? null : { key: user.avatar.key, url: user.avatar.url }}
      name={user?.name ?? null}
      handle={user?.handle ?? null}
      decorative
      ground="tint"
    />
  );
}

/** Somebody of a group on a line of its own: who it is, a word on their part in it, and what can be done. */
export function PersonLine({
  user,
  note = null,
  children,
  testID,
}: {
  /** Null for a person who is hidden. */
  user: UserSummary | null;
  note?: string | null;
  children?: ReactNode;
  testID?: string;
}): JSX.Element {
  const { t } = useInboxT();
  const { name, under } = personWords(user, note, t);
  return (
    <View style={LINE} {...(testID === undefined ? {} : { testID })}>
      {personFace(user)}
      <View style={WORDS}>
        <Text role="label" numberOfLines={1}>
          {name}
        </Text>
        {under === '' ? null : (
          <Text role="caption" tone="secondary" numberOfLines={1}>
            {under}
          </Text>
        )}
      </View>
      {/* In a box of its own a button stands in the middle of the line. */}
      {children === undefined ? null : <View>{children}</View>}
    </View>
  );
}

/** Somebody who will be asked. */
export function InvitedPerson({ user }: { user: UserSummary }): JSX.Element {
  return <PersonLine user={user} testID="messages.invited" />;
}
