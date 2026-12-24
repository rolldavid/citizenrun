import { useState } from 'react';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';
import Animated from 'react-native-reanimated';

import { elevationStyle } from '@/ui/elevation';
import { usePressMotion } from '@/ui/motion';
import { useTheme } from '@/ui/theme';
import { radius, size, space } from '@/ui/tokens';

import { Avatar, avatarInitials } from './avatar';
import { WordSpace } from './fact-row';
import { Icon } from './icon';
import { OverTarget, TouchTold, UNTOUCHED } from './list-row';
import { Pressable } from './pressable';
import { Text } from './text';

export type ConversationRowProps = {
  /** The other member of the conversation. */
  person: { image: { key: string; url: string } | null; name: string | null; handle: string };
  /** One line of the last message, as the caller words it; null where that message was removed. */
  preview: string | null;
  /** "3 h" */
  ageLabel: string;
  unread: boolean;
  muted?: boolean;
  /** The open thread, in a list that stands beside it. */
  selected?: boolean;
  href: string;
  testID: string;
};

/** A handle as it is written. */
const AT = '@';

const CARD: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  minHeight: size.listRowMin,
  paddingVertical: space.x2,
  paddingHorizontal: space.rowPadding,
  borderRadius: radius.row,
};
const LEADING: ViewStyle = { marginRight: space.x3 };
const AVATAR_ROOM: ViewStyle = { width: size.avatar.sm, height: size.avatar.sm };
const WORDS: ViewStyle = { flex: 1, minWidth: 0 };
const LINE: ViewStyle = { flexDirection: 'row', alignItems: 'center' };
const TITLE: ViewStyle = {
  flex: 1,
  minWidth: 0,
  flexDirection: 'row',
  alignItems: 'baseline',
  gap: space.x1,
};
const NAME: ViewStyle = { flexShrink: 1 };
// The handle takes the room the name leaves, and is cut short before the name is. It keeps room for
// its start beside the longest name: the row's name says it, so the row shows it.
const HANDLE: ViewStyle = { flex: 1, minWidth: size.target };
const AGE: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  gap: space.x1,
  marginLeft: space.x2,
};
const PREVIEW: ViewStyle = { flex: 1, minWidth: 0 };
const DOT: ViewStyle = {
  width: size.unreadDot,
  height: size.unreadDot,
  borderRadius: radius.full,
  marginLeft: space.x2,
};
const UNSEEN = {
  'aria-hidden': true,
  accessibilityElementsHidden: true,
  importantForAccessibility: 'no-hide-descendants',
} as const;

/**
 * C-ConversationRow: one conversation of the inbox or of Requests, as a row card. A round avatar,
 * the name with the handle after it and the age at the end of that line, then one line of the last
 * message, at full contrast while unread, with a round brand dot at its end. A muted conversation
 * adds the mute icon after the age. The preview is always plain text: a link in it is never a link
 * here. The open thread's row is the brand color with its words in the color that reads on it, and
 * takes no hover or pressed fill. The row is one link whose name says the words it shows, in the
 * order it draws them: who, when and what, and that it is unread or muted. An avatar's initials
 * are drawn over the row's target and never in it.
 */
export function ConversationRow({
  person,
  preview,
  ageLabel,
  unread,
  muted = false,
  selected = false,
  href,
  testID,
}: ConversationRowProps): JSX.Element {
  const theme = useTheme();
  const { t } = useTranslation('common');
  // A row that draws an avatar over its target moves as one with it when pressed.
  const [touch, tell] = useState(UNTOUCHED);
  const press = usePressMotion('control', touch.pressed);

  const handle = AT + person.handle;
  const drawnPreview = preview ?? t('ui.message.removed');
  // The name says the words the row shows, in the order it draws them (D-874).
  const who = person.name === null ? handle : `${person.name}. ${handle}`;
  const parts = { name: who, preview: drawnPreview, time: ageLabel };
  const said = muted ? t('ui.conversation.labelMuted', parts) : t('ui.conversation.label', parts);
  const name = unread ? t('ui.row.unread', { label: said }) : said;
  // On the selected ground every word, the icon and the dot take the color that reads there.
  const quiet = selected ? 'onBrand' : 'secondary';
  const strong = selected ? 'onBrand' : 'primary';
  const lettered = person.image === null && avatarInitials(person.name, person.handle) !== '';
  const avatar = (
    // The name is printed beside it.
    <Avatar
      size="sm"
      image={person.image}
      name={person.name}
      handle={person.handle}
      decorative={true}
    />
  );

  const target = (
    <Pressable
      role="link"
      href={href}
      label={name}
      // A row card has a ground of its own, so it paints its fills itself and scales when pressed;
      // with an avatar over it, it is scaled from outside, so the two move as one.
      hover="none"
      feedback={lettered ? 'none' : 'move'}
      radius={radius.row}
      current={selected}
      testID={testID}
    >
      {({ hovered, pressed }) => {
        const ground = selected
          ? theme.color.selectedBg
          : pressed
            ? theme.color.pressedBg
            : hovered
              ? theme.color.hoverBg
              : theme.color.surface;
        return (
          <>
            {lettered ? <TouchTold hovered={hovered} pressed={pressed} tell={tell} /> : null}
            <View style={[CARD, elevationStyle(theme.name, 'raised'), { backgroundColor: ground }]}>
              <View style={LEADING}>{lettered ? <View style={AVATAR_ROOM} /> : avatar}</View>
              <View style={WORDS}>
                <View style={LINE}>
                  <View style={TITLE}>
                    <View style={NAME}>
                      <Text role="label" tone={strong} numberOfLines={1}>
                        {person.name ?? handle}
                      </Text>
                    </View>
                    {person.name === null ? null : (
                      <View style={HANDLE}>
                        <Text role="meta" tone={quiet} numberOfLines={1}>
                          {handle}
                        </Text>
                      </View>
                    )}
                  </View>
                  {/* Each part stands in a box of its own: a space keeps its last word from
                      running into the next part's first, so the row's text reads as its name. */}
                  <WordSpace />
                  <View style={AGE}>
                    <Text role="caption" tone={quiet}>
                      {ageLabel}
                    </Text>
                    {muted ? <Icon name="mute" size="small" tone={quiet} /> : null}
                  </View>
                  <WordSpace />
                </View>
                <View style={LINE}>
                  <View style={PREVIEW}>
                    <Text
                      role="caption"
                      tone={unread ? strong : quiet}
                      numberOfLines={1}
                      testID={`${testID}-preview`}
                    >
                      {drawnPreview}
                    </Text>
                  </View>
                  {unread ? (
                    <View
                      style={[
                        DOT,
                        {
                          backgroundColor: selected ? theme.color.selectedText : theme.color.brand,
                        },
                      ]}
                      testID={`${testID}-dot`}
                      {...UNSEEN}
                    />
                  ) : null}
                </View>
              </View>
            </View>
          </>
        );
      }}
    </Pressable>
  );

  if (!lettered) {
    return target;
  }
  return (
    <Animated.View style={press.style}>
      {target}
      <OverTarget left={space.rowPadding}>{avatar}</OverTarget>
    </Animated.View>
  );
}
