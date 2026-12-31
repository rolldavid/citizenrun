import { typeRoles } from '@citizenrun/shared';
import { memo, useState } from 'react';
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
import { useLargerText } from './crowded-beside';
import { Icon } from './icon';
import { OverTarget, TouchTold, UNTOUCHED } from './list-row';
import { OfficeTile } from './office-tile';
import { Pressable } from './pressable';
import { Text, TextScaleLimit } from './text';
import { WordSpace } from './word-space';

/** Who or what a chat is with: a round face, an office's rounded square, or the letters of a group. */
export type ChatPicture =
  | {
      kind: 'person';
      image: { key: string; url: string } | null;
      name: string | null;
      handle: string | null;
    }
  | { kind: 'office'; illustration: string | null }
  | { kind: 'group'; name: string };

export type ChatRowProps = {
  picture: ChatPicture;
  /** What kind of chat it is, and where: "Discussion · Cedar Bend". */
  detail: string;
  title: string;
  /** One line of the last message, as the caller words it. */
  preview: string;
  /** "10:42", "Yesterday" */
  time: string;
  unread: boolean;
  /** The word that says it is muted; null while it is not. */
  muted: string | null;
  /** The open chat, in a list that stands beside it. */
  selected?: boolean;
  href: string;
  testID: string;
};

const SIDE = size.avatar.md;
const CARD: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  minHeight: size.listRowMin,
  paddingVertical: space.x2,
  paddingHorizontal: space.rowPadding,
  borderRadius: radius.row,
};
const LEADING: ViewStyle = { width: SIDE, height: SIDE, marginRight: space.x3 };
const WORDS: ViewStyle = { flex: 1, minWidth: 0 };
const LINE: ViewStyle = { flexDirection: 'row', alignItems: 'center' };
/** Where the place takes a second line, the time stays on the first. */
const FIRST_LINE: ViewStyle = { flexDirection: 'row', alignItems: 'flex-start' };
const START: ViewStyle = { flex: 1, minWidth: 0 };
const END: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  gap: space.x1,
  marginLeft: space.x2,
};
const DOT: ViewStyle = {
  width: size.unreadDot,
  height: size.unreadDot,
  borderRadius: radius.full,
  marginLeft: space.x2,
};
const LETTERS: ViewStyle = {
  width: SIDE,
  height: SIDE,
  borderRadius: radius.tile,
  alignItems: 'center',
  justifyContent: 'center',
  overflow: 'hidden',
};
const IN_BAR: ViewStyle = {
  width: size.avatar.sm,
  height: size.avatar.sm,
  borderRadius: radius.small,
};
/** Two capitals stay inside the square as far as they grow with the text. */
const LETTERS_MOST =
  (SIDE * (typeRoles.initialsSm.size / size.avatar.xs)) / typeRoles.initialsMd.size;
const UNSEEN = {
  'aria-hidden': true,
  accessibilityElementsHidden: true,
  importantForAccessibility: 'no-hide-descendants',
} as const;

/** What stands between two parts of the row's name. */
const STOP = '. ';

/** The letters of a group in a rounded square, so that no group is taken for a person. */
export function GroupLetters({
  name,
  inBar = false,
}: {
  name: string;
  inBar?: boolean;
}): JSX.Element {
  const theme = useTheme();
  return (
    <View
      style={[LETTERS, inBar ? IN_BAR : null, { backgroundColor: theme.color.tintViolet }]}
      {...UNSEEN}
    >
      <TextScaleLimit max={LETTERS_MOST}>
        <Text role={inBar ? 'initialsSm' : 'initialsMd'} tone="onTintViolet">
          {avatarInitials(name, null)}
        </Text>
      </TextScaleLimit>
    </View>
  );
}

/** The picture of a chat, as its row shows it, or smaller in the bar over the open chat. */
export function ChatPictureView({
  picture,
  inBar = false,
  onTint = false,
}: {
  picture: ChatPicture;
  inBar?: boolean;
  /** It stands on the tint of the open chat's row. */
  onTint?: boolean;
}): JSX.Element {
  switch (picture.kind) {
    case 'person':
      return (
        <Avatar
          size={inBar ? 'sm' : 'md'}
          image={picture.image}
          name={picture.name}
          handle={picture.handle}
          decorative={true}
          ground={onTint ? 'surface' : 'tint'}
        />
      );
    case 'office':
      return (
        <OfficeTile
          illustration={picture.illustration}
          size={inBar ? 'md' : 'lg'}
          decorative={true}
        />
      );
    case 'group':
      return <GroupLetters name={picture.name} inBar={inBar} />;
  }
}

/** True where the picture is letters: they are for the eye alone, so they stand over the target. */
function isLettered(picture: ChatPicture): boolean {
  if (picture.kind === 'office') return false;
  if (picture.kind === 'group') return true;
  return picture.image === null && avatarInitials(picture.name, picture.handle) !== '';
}

/**
 * C-ChatRow: one chat of the inbox, as a row card. Its picture tells the three kinds apart before a
 * word is read, and the first line says the kind and the place. The name follows, then one line of
 * the last message, at full contrast while unread, with a round brand dot at its end. The time
 * stands at the end of the first line, and a muted chat has the mute icon after it. In larger text
 * the place takes the lines it needs. The open chat lies flat on the blue tint. The row is one link whose name says its words in the order it draws
 * them.
 */
export const ChatRow = memo(function ChatRow({
  picture,
  detail,
  title,
  preview,
  time,
  unread,
  muted,
  selected = false,
  href,
  testID,
}: ChatRowProps): JSX.Element {
  const theme = useTheme();
  const { t } = useTranslation('common');
  const larger = useLargerText();
  const [touch, tell] = useState(UNTOUCHED);
  const press = usePressMotion('control', touch.pressed);

  const said = [detail, time, title, preview, muted ?? ''].filter((part) => part !== '').join(STOP);
  const lettered = isLettered(picture);
  const drawn = <ChatPictureView picture={picture} onTint={selected} />;

  const target = (
    <Pressable
      role="link"
      href={href}
      label={unread ? t('ui.row.unread', { label: said }) : said}
      // A row card has a ground of its own, so it paints its fills itself and scales when pressed;
      // with letters over it, it is scaled from outside, so the two move as one.
      hover="none"
      feedback={lettered ? 'none' : 'move'}
      radius={radius.row}
      current={selected}
      testID={testID}
    >
      {({ hovered, pressed }) => {
        const ground = selected
          ? theme.color.tintBlue
          : pressed
            ? theme.color.pressedBg
            : hovered
              ? theme.color.hoverBg
              : theme.color.surface;
        return (
          <>
            {lettered ? <TouchTold hovered={hovered} pressed={pressed} tell={tell} /> : null}
            <View
              style={[
                CARD,
                selected ? null : elevationStyle(theme.name, 'raised'),
                { backgroundColor: ground },
              ]}
            >
              <View style={LEADING}>{lettered ? null : drawn}</View>
              <View style={WORDS}>
                <View style={larger ? FIRST_LINE : LINE}>
                  <View style={START}>
                    <Text role="caption" tone="secondary" {...(larger ? {} : { numberOfLines: 1 })}>
                      {detail}
                    </Text>
                  </View>
                  {/* Each part stands in a box of its own: a space keeps its last word from running
                      into the next part's first, so the row's text reads as its name. */}
                  <WordSpace />
                  <View style={END}>
                    <Text role="caption" tone="secondary" testID={`${testID}-time`}>
                      {time}
                    </Text>
                    {muted === null ? null : <Icon name="mute" size="small" tone="secondary" />}
                  </View>
                  <WordSpace />
                </View>
                <Text role="label" tone={selected ? 'onTintBlue' : 'primary'} numberOfLines={2}>
                  {title}
                </Text>
                <WordSpace />
                <View style={LINE}>
                  <View style={START}>
                    <Text
                      role="caption"
                      tone={unread || selected ? 'primary' : 'secondary'}
                      numberOfLines={1}
                      testID={`${testID}-preview`}
                    >
                      {preview}
                    </Text>
                  </View>
                  {unread ? (
                    <View
                      style={[DOT, { backgroundColor: theme.color.brand }]}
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

  if (!lettered) return target;
  return (
    <Animated.View style={press.style}>
      {target}
      <OverTarget left={space.rowPadding}>{drawn}</OverTarget>
    </Animated.View>
  );
});
