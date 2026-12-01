import { assertNever } from '@citizenrun/shared';
import type { JSX, ReactElement, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { elevationStyle } from '@/ui/elevation';
import type { IconName } from '@/ui/icons';
import { useTheme } from '@/ui/theme';
import { radius, size, space } from '@/ui/tokens';
import type { ColorToken } from '@/ui/tokens';

import { Avatar } from './avatar';
import { AvatarStack, AvatarStackGroundContext } from './avatar-stack';
import type { AvatarStackProps } from './avatar-stack';
import { Icon } from './icon';
import { Notice } from './notice';
import { OfficeTile } from './office-tile';
import { Pressable } from './pressable';
import { Text } from './text';

export type NotificationRowProps = {
  leading:
    | {
        kind: 'avatar';
        image: { key: string; url: string } | null;
        name: string | null;
        handle: string | null;
      }
    | { kind: 'avatars'; people: AvatarStackProps['people'] }
    | { kind: 'office'; illustration: string | null }
    | { kind: 'icon'; icon: IconName };
  /** One sentence from one key: the names in bodyStrong, the rest in body. */
  text: ReactNode;
  /** The same sentence as plain text: the accessible name, and the words of the pinned form. */
  accessibleText: string;
  ageLabel: string;
  unread: boolean;
  /** Draws the row as a notice with the pin icon, with no age and no dot. */
  pinned?: boolean;
  /** A small C-Button or a C-FollowButton: a target of its own, beside the row or under the notice. */
  action?: ReactElement | null;
  href: string | null;
  /** Called when the row, or a pinned row's notice, is pressed, before `href` is followed. */
  onPress?: () => void;
  testID: string;
};

// The room under a row: a list of these draws no separator of its own.
const UNDER: ViewStyle = { paddingBottom: space.x2 };
const CARD: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  minHeight: size.listRowMin,
  paddingVertical: space.x2,
  paddingHorizontal: space.rowPadding,
  borderRadius: radius.row,
};
const MAIN: ViewStyle = { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center' };
const LEADING: ViewStyle = { marginRight: space.x3 };
const WORDS: ViewStyle = { flex: 1, minWidth: 0, gap: space.x1 };
// An icon stands where an avatar would, so every sentence of a list starts on one edge.
const ICON_BOX: ViewStyle = {
  width: size.avatar.sm,
  height: size.avatar.sm,
  alignItems: 'center',
  justifyContent: 'center',
};
// The action and the dot: 8 from the words and 8 from each other.
const TAIL: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  gap: space.x2,
  marginLeft: space.x2,
};
const DOT: ViewStyle = {
  width: size.unreadDot,
  height: size.unreadDot,
  borderRadius: radius.full,
};
// The part of a row that is a link while its action is a target of its own.
const LINK_PART: ViewStyle = { flex: 1, minWidth: 0 };
const PINNED_ACTION: ViewStyle = { marginTop: space.x2, alignItems: 'flex-end' };
const UNSEEN = {
  'aria-hidden': true,
  accessibilityElementsHidden: true,
  importantForAccessibility: 'no-hide-descendants',
} as const;

/** What stands before the sentence. Every kind is hidden from screen readers: the sentence names it. */
function Leading({ leading }: { leading: NotificationRowProps['leading'] }): JSX.Element {
  switch (leading.kind) {
    case 'avatar':
      return (
        <Avatar
          size="sm"
          image={leading.image}
          name={leading.name}
          handle={leading.handle}
          decorative={true}
        />
      );
    case 'avatars':
      return <AvatarStack people={leading.people} />;
    case 'office':
      return <OfficeTile size="md" illustration={leading.illustration} decorative={true} />;
    case 'icon':
      return (
        <View style={ICON_BOX}>
          <Icon name={leading.icon} size="standard" tone="primary" />
        </View>
      );
    default:
      return assertNever(leading);
  }
}

/**
 * C-NotificationRow: one row of Activity. A row card with what the notification is about at its
 * start, one sentence of at most three lines with the names in the strong face, and its age under
 * it; unread adds a round brand dot at the end and says so in the name. With an address the row
 * is a link, and an action stands beside it as a target of its own, so a press on one never
 * reaches the other. A press is reported once before the address is followed, and a row with a
 * press and no address is a button. A pinned row is an information notice with the pin icon
 * instead, with no age and no dot, and its action under it.
 */
export function NotificationRow({
  leading,
  text,
  accessibleText,
  ageLabel,
  unread,
  pinned = false,
  action = null,
  href,
  onPress,
  testID,
}: NotificationRowProps): JSX.Element {
  const theme = useTheme();
  const { t } = useTranslation('common');
  // A row with an address or a press is one target: a link where it leads somewhere, else a button.
  const isTarget = href !== null || onPress !== undefined;
  const role = href === null ? 'button' : 'link';
  const follows = href === null ? {} : { href };
  const reports = onPress === undefined ? {} : { onPress };

  if (pinned) {
    const said = t('ui.notification.pinned', { text: accessibleText });
    const notice = (
      <Notice kind="info" icon="pin" text={accessibleText} testID={`${testID}-notice`} />
    );
    return (
      <View style={UNDER} {...(isTarget ? {} : { testID })}>
        {!isTarget ? (
          notice
        ) : (
          <Pressable
            role={role}
            {...follows}
            {...reports}
            label={unread ? t('ui.row.unread', { label: said }) : said}
            hover="none"
            feedback="move"
            radius={radius.control}
            testID={testID}
          >
            {notice}
          </Pressable>
        )}
        {action === null ? null : <View style={PINNED_ACTION}>{action}</View>}
      </View>
    );
  }

  const said = t('ui.notification.withAge', { text: accessibleText, age: ageLabel });
  const name = unread ? t('ui.row.unread', { label: said }) : said;
  const shadow = elevationStyle(theme.name, 'raised');
  /** The leading element and the words, on the ground they stand on now. */
  const main = (ground: ColorToken): ReactNode => (
    <View style={MAIN}>
      <View style={LEADING}>
        <AvatarStackGroundContext.Provider value={ground}>
          <Leading leading={leading} />
        </AvatarStackGroundContext.Provider>
      </View>
      <View style={WORDS}>
        <Text role="body" numberOfLines={3}>
          {text}
        </Text>
        <Text role="caption" tone="secondary">
          {ageLabel}
        </Text>
      </View>
    </View>
  );
  const dot = unread ? (
    <View style={[DOT, { backgroundColor: theme.color.brand }]} {...UNSEEN} />
  ) : null;
  const tail =
    action === null && dot === null ? null : (
      <View style={TAIL}>
        {action}
        {dot}
      </View>
    );

  if (!isTarget) {
    return (
      <View style={UNDER}>
        <View style={[CARD, shadow, { backgroundColor: theme.color.surface }]} testID={testID}>
          {main('surface')}
          {tail}
        </View>
      </View>
    );
  }
  if (action !== null) {
    // The link holds the leading element and the words; the action is its sibling in the card.
    return (
      <View style={UNDER}>
        <View style={[CARD, shadow, { backgroundColor: theme.color.surface }]}>
          <View style={LINK_PART}>
            <Pressable
              role={role}
              {...follows}
              {...reports}
              label={name}
              hover="fill"
              feedback="fill"
              radius={radius.small}
              testID={testID}
            >
              {({ hovered, pressed }) =>
                main(pressed ? 'pressedBg' : hovered ? 'hoverBg' : 'surface')
              }
            </Pressable>
          </View>
          {tail}
        </View>
      </View>
    );
  }
  return (
    <View style={UNDER}>
      <Pressable
        role={role}
        {...follows}
        {...reports}
        label={name}
        // A row card has a ground of its own, so it paints its fills itself and scales when pressed.
        hover="none"
        feedback="move"
        radius={radius.row}
        testID={testID}
      >
        {({ hovered, pressed }) => {
          const ground = pressed ? 'pressedBg' : hovered ? 'hoverBg' : 'surface';
          return (
            <View style={[CARD, shadow, { backgroundColor: theme.color[ground] }]}>
              {main(ground)}
              {tail}
            </View>
          );
        }}
      </Pressable>
    </View>
  );
}
