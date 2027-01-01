import type { TFunction } from '@citizenrun/shared';
import { useRef, useState } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { TextInstance, ViewStyle } from 'react-native';

import type { Href } from '@/lib/view-models/common.types';
import { ChatPictureView } from '@/ui/components/chat-row';
import { Link } from '@/ui/components/link';
import { Tag } from '@/ui/components/tag';
import { Text } from '@/ui/components/text';
import { useCountedHeading, useFocusOnMount } from '@/ui/focus';
import type { AppBarProps } from '@/ui/shells/app-bar';
import { useTheme } from '@/ui/theme';
import { rule, size, space } from '@/ui/tokens';

import type { RoomMember } from '../view-models/room.types';

import { useInboxT } from './inbox-t';
import type { RoomHead } from './present-room';
import { THREAD_COLUMN } from './thread-column';

const ROOM: ViewStyle = { flexDirection: 'row', alignItems: 'center', gap: space.x3 };
const WORDS: ViewStyle = { flex: 1, minWidth: 0 };
const STRIP: ViewStyle = {
  ...THREAD_COLUMN,
  flexDirection: 'row',
  alignItems: 'center',
  gap: space.x3,
  minHeight: size.target,
  paddingVertical: space.x1,
};
const KIND: ViewStyle = { flex: 1, minWidth: 0 };
const RECORD = { width: size.target, height: size.icon.medium };

/** What a room is about, in the bar's middle: its picture, its name, its kind and its place. */
function RoomTitle({ head, takesFocus }: { head: RoomHead; takesFocus: boolean }): JSX.Element {
  const heading = useRef<TextInstance>(null);
  const none = useRef<TextInstance>(null);
  // As the room opened: a window that changes its width moves the focus nowhere.
  const [takes] = useState(takesFocus);
  useFocusOnMount(takes ? heading : none);
  useCountedHeading(heading);
  return (
    <View style={ROOM}>
      <ChatPictureView picture={head.picture} inBar={true} />
      <View style={WORDS}>
        <Text ref={heading} role="label" heading={1} numberOfLines={1} testID="messages.room-title">
          {head.title}
        </Text>
        <Text role="meta" tone="secondary" numberOfLines={1} testID="messages.room-detail">
          {head.detail}
        </Text>
      </View>
    </View>
  );
}

/** The bar of a room: back, what it is about, and the button that opens its menu. */
export function roomAppBarProps(input: {
  head: RoomHead;
  onBack: (() => void) | null;
  /** Null for somebody who is not in the room: there is nothing to choose. */
  onOpenMenu: (() => void) | null;
  /** The field of the room takes the focus as it opens, and the heading does not. */
  fieldTakesFocus: boolean;
  t: TFunction;
}): Extract<AppBarProps, { variant: 'screen' }> {
  const { head, onBack, onOpenMenu, fieldTakesFocus, t } = input;
  return {
    variant: 'screen',
    title: null,
    onBack,
    ...(onOpenMenu === null
      ? {}
      : {
          action: {
            icon: 'more',
            label: t('messages:room.menu'),
            onPress: onOpenMenu,
            testID: 'messages.menu',
          },
        }),
    center: <RoomTitle head={head} takesFocus={!fieldTakesFocus} />,
  };
}

/** Under the bar of a discussion, always in sight: that it is public, and the way to its record. A group has none. */
export function AudienceStrip({
  audience,
  recordHref,
  gutter,
}: {
  /** Who can read it, as the server says it. */
  audience: RoomMember['room']['audience'];
  /** Null in a group, which is about no record. */
  recordHref: Href | null;
  gutter: number;
}): JSX.Element | null {
  const { t } = useInboxT();
  const theme = useTheme();
  if (audience === 'invited_members') return null;
  return (
    <View
      style={{
        marginHorizontal: -gutter,
        borderBottomWidth: rule.hairline,
        borderBottomColor: theme.color.ruleSoft,
      }}
      testID="messages.audience"
    >
      {/* On the line of the messages under it, which keep the gutter inside their column. */}
      <View style={[STRIP, { paddingHorizontal: gutter }]}>
        <View style={KIND}>
          <Tag
            variant="outline"
            label={t('messages:room.public')}
            said={t('messages:room.publicSaid')}
          />
        </View>
        {recordHref === null ? null : (
          <Link
            href={recordHref}
            variant="bare"
            drawn={RECORD}
            label={t('messages:room.record')}
            testID="messages.record"
          >
            <Text role="label" tone="brand">
              {t('messages:room.record')}
            </Text>
          </Link>
        )}
      </View>
    </View>
  );
}
