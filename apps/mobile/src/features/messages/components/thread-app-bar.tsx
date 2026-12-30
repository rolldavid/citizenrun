import type { TFunction } from '@citizenrun/shared';
import { useRef, useState } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { TextInstance, ViewStyle } from 'react-native';

import type { UserEntry } from '@/lib/view-models/common.types';
import { Avatar, avatarInitials } from '@/ui/components/avatar';
import { Link } from '@/ui/components/link';
import { OverTarget } from '@/ui/components/list-row';
import { Text } from '@/ui/components/text';
import { useCountedHeading, useFocusOnMount } from '@/ui/focus';
import type { AppBarProps } from '@/ui/shells/app-bar';
import { size, space } from '@/ui/tokens';

/** A handle as it is written. */
const AT = '@';

// The avatar and the name stand right after the back button, from the start of the bar.
const PERSON: ViewStyle = { flexDirection: 'row', alignItems: 'center', gap: space.x3 };
const WORDS: ViewStyle = { flex: 1, minWidth: 0 };
// The link is at least as high as the avatar, and the bar has the room its target needs beyond it.
const DRAWN = { width: size.target, height: size.avatar.sm };
const AVATAR_ROOM: ViewStyle = { width: size.avatar.sm, height: size.avatar.sm };

/**
 * The other member of the thread in the bar's middle: a round avatar, the name over the handle, or
 * the handle alone for an account with no name, as one link to the profile. The name is the
 * screen's heading and takes the focus when the thread opens, so a screen reader says whose
 * thread it is; where the field of the thread takes it, the field says so. An avatar's initials are drawn over the link and never in it: the link keeps the
 * avatar's room, so its name holds every word it shows.
 */
function ThreadPerson({
  other,
  takesFocus,
}: {
  other: UserEntry;
  takesFocus: boolean;
}): JSX.Element {
  const heading = useRef<TextInstance>(null);
  const none = useRef<TextInstance>(null);
  // As the thread opened: a window that changes its width moves the focus nowhere.
  const [takes] = useState(takesFocus);
  useFocusOnMount(takes ? heading : none);
  useCountedHeading(heading);
  const { user } = other;
  const written = AT + user.handle;
  const lettered = user.avatar === null && avatarInitials(user.name, user.handle) !== '';
  const avatar = (
    <Avatar
      size="sm"
      image={user.avatar === null ? null : { key: user.avatar.key, url: user.avatar.url }}
      name={user.name}
      handle={user.handle}
      // The name is printed beside it.
      decorative={true}
      ground="tint"
    />
  );
  const link = (
    <Link
      href={other.href}
      variant="bare"
      label={user.name === null ? written : `${user.name}. ${written}`}
      drawn={DRAWN}
      testID="messages.thread-profile"
    >
      <View style={PERSON}>
        {lettered ? <View style={AVATAR_ROOM} /> : avatar}
        <View style={WORDS}>
          <Text ref={heading} role="label" heading={1} numberOfLines={1}>
            {user.name ?? written}
          </Text>
          {user.name === null ? null : (
            <Text role="meta" tone="secondary" numberOfLines={1}>
              {written}
            </Text>
          )}
        </View>
      </View>
    </Link>
  );
  if (!lettered) {
    return link;
  }
  return (
    <View>
      {link}
      <OverTarget left={0}>{avatar}</OverTarget>
    </View>
  );
}

/**
 * The bar of a thread: back, the other member in the title's place, and the button that opens the
 * conversation's menu. The screen adds the ref of the button's box, which the menu stands by.
 */
export function threadAppBarProps(input: {
  other: UserEntry;
  onBack: (() => void) | null;
  onOpenMenu: () => void;
  /** The thread's field takes the focus as the thread opens, and the heading does not. */
  fieldTakesFocus: boolean;
  t: TFunction;
}): Extract<AppBarProps, { variant: 'screen' }> {
  return {
    variant: 'screen',
    title: null,
    onBack: input.onBack,
    action: {
      icon: 'info',
      label: input.t('messages:menu.open'),
      onPress: input.onOpenMenu,
      testID: 'messages.menu',
    },
    center: <ThreadPerson other={input.other} takesFocus={!input.fieldTakesFocus} />,
  };
}
