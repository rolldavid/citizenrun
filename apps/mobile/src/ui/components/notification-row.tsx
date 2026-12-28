import { assertNever } from '@citizenrun/shared';
import { Suspense, lazy, useState } from 'react';
import type { JSX, ReactElement, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';
import Animated from 'react-native-reanimated';

import { elevationStyle } from '@/ui/elevation';
import type { IconName } from '@/ui/icons';
import { usePressMotion } from '@/ui/motion';
import { useTheme } from '@/ui/theme';
import { radius, size, space } from '@/ui/tokens';
import type { ColorToken } from '@/ui/tokens';

import { Avatar, avatarInitials } from './avatar';
import { AvatarStack, AvatarStackGroundContext } from './avatar-stack';
import type { AvatarStackProps } from './avatar-stack';
import { useCrowdedBeside, useLargerText } from './crowded-beside';
import { Icon } from './icon';
import { OverTarget, TouchTold, UNTOUCHED } from './list-row';
import { Notice } from './notice';
import { OfficeTile } from './office-tile';
import { Pressable } from './pressable';
import { ROW_OUTSET } from './row-room';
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
  /** A line under the sentence that is never cut: its source, and what the sentence leaves out. */
  note?: string | null;
  ageLabel: string;
  unread: boolean;
  /** Draws the row as a notice with the pin icon, with no age and no dot. */
  pinned?: boolean;
  /** The post the row is about, by its picture: part of the row's own target. A notice draws none. */
  thumb?: { key: string; url: string } | null;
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
// Where an action beside the sentence would leave it a column a few letters wide, the action goes
// under the leading element, the sentence and the dot, at the card's end.
const CARD_STACKED: ViewStyle = { ...CARD, flexDirection: 'column', alignItems: 'stretch' };
const CARD_LINE: ViewStyle = { flexDirection: 'row', alignItems: 'center' };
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
/** The image library's view, loaded when the first picture is drawn: a row with none never asks for it. */
const ThumbImage = lazy(async () => ({ default: (await import('expo-image')).Image }));

// The post's picture: a square as high as a target, on a quiet ground until it has loaded.
const THUMB: ViewStyle = {
  width: size.target,
  height: size.target,
  borderRadius: radius.small,
  overflow: 'hidden',
};
// Typed by what it holds: the style of an image.
const THUMB_PICTURE = { width: size.target, height: size.target } as const;
// The picture, the action and the dot: 8 from the words and 8 from each other.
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
// A row, so the action stands at the end whatever its own alignment.
const ACTION_UNDER: ViewStyle = {
  marginTop: space.x2,
  flexDirection: 'row',
  justifyContent: 'flex-end',
};
const UNSEEN = {
  'aria-hidden': true,
  accessibilityElementsHidden: true,
  importantForAccessibility: 'no-hide-descendants',
} as const;

type Leading = NotificationRowProps['leading'];
type Person = AvatarStackProps['people'][number];

/** True for a person whose avatar prints initials: one with no photo and a name or a handle. */
function initialed(person: Person): boolean {
  return person.image === null && avatarInitials(person.name, person.handle) !== '';
}

// The room of a row's avatar, of one small avatar of a stack, and of a stack of two (C-AvatarStack).
const AVATAR_ROOM: ViewStyle = { width: size.avatar.sm, height: size.avatar.sm };
const STACKED_ROOM: ViewStyle = { width: size.avatar.xs, height: size.avatar.xs };
const STACK_ROOM: ViewStyle = {
  width: size.avatar.xs * 2 - size.avatarStackOverlap,
  height: size.avatar.xs,
};

/**
 * The room of a leading element that prints initials, an avatar or a stack with one among the two
 * it draws; null for any other. A target keeps that room, empty, and the avatars lie over it.
 */
function roomOfInitials(leading: Leading): ViewStyle | null {
  switch (leading.kind) {
    case 'avatar':
      return initialed(leading) ? AVATAR_ROOM : null;
    case 'avatars': {
      const drawn = leading.people.slice(0, 2);
      if (!drawn.some(initialed)) {
        return null;
      }
      return drawn.length === 2 ? STACK_ROOM : STACKED_ROOM;
    }
    case 'office':
    case 'icon':
      return null;
    default:
      return assertNever(leading);
  }
}

/** The ground a row stands on while a pointer is on it, while it is pressed, and at rest. */
function groundFor(hovered: boolean, pressed: boolean): ColorToken {
  return pressed ? 'pressedBg' : hovered ? 'hoverBg' : 'surface';
}

/** What stands before the sentence. Every kind is hidden from screen readers: the sentence names it. */
function LeadingElement({ leading }: { leading: Leading }): JSX.Element {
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

/** The post's picture at a row's end. The sentence says what the row is about, so it says nothing. */
function Thumb({ thumb, testID }: { thumb: { key: string; url: string }; testID: string }) {
  const theme = useTheme();
  return (
    <View style={[THUMB, { backgroundColor: theme.color.well }]} testID={testID} {...UNSEEN}>
      <Suspense fallback={null}>
        <ThumbImage
          source={{ uri: thumb.url }}
          recyclingKey={thumb.key}
          contentFit="cover"
          alt=""
          accessibilityLabel=""
          style={THUMB_PICTURE}
        />
      </Suspense>
    </View>
  );
}

/**
 * C-NotificationRow: one row of Activity. A row card with what the notification is about at its
 * start, one sentence of at most three lines with the names in the strong face, a note such as its
 * source where it has one, and its age under it; unread adds a round brand dot at the end and says so in the name. A row about a post ends in
 * the post's picture, which is part of the row. With an address the row
 * is a link, and an action stands beside it as a target of its own, so a press on one never
 * reaches the other. A press is reported once before the address is followed, and a row with a
 * press and no address is a button. A pinned row is an information notice with the pin icon
 * instead, with no age and no dot, and its action under it. An avatar's initials are drawn over
 * the row's target and never in it, so the target's name holds every word in it.
 */
export function NotificationRow({
  leading,
  text,
  accessibleText,
  note = null,
  ageLabel,
  unread,
  pinned = false,
  thumb = null,
  action = null,
  href,
  onPress,
  testID,
}: NotificationRowProps): JSX.Element {
  const theme = useTheme();
  const { t } = useTranslation('common');
  // A row that draws an avatar over its target moves as one with it when pressed.
  const [touch, tell] = useState(UNTOUCHED);
  const press = usePressMotion('control', touch.pressed);
  // At the default text size the sentence is cut at three lines; with larger text it is drawn
  // whole, so a report's outcome and a comment's words are never cut short.
  const larger = useLargerText();
  const lines = larger ? {} : { numberOfLines: 3 };
  // The sentence keeps a column of its own beside the action until larger text narrows it.
  const crowded = useCrowdedBeside(!pinned && action !== null) && larger;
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
  /**
   * The leading element and the words, on the ground they stand on now; inside a target, the empty
   * `room` of avatars that lie over it stands in the leading element's place.
   */
  const main = (ground: ColorToken, room: ViewStyle | null = null): ReactNode => (
    <View style={MAIN}>
      <View style={LEADING}>
        {room === null ? (
          <AvatarStackGroundContext.Provider value={ground}>
            <LeadingElement leading={leading} />
          </AvatarStackGroundContext.Provider>
        ) : (
          <View style={room} />
        )}
      </View>
      <View style={WORDS}>
        <Text role="body" {...lines}>
          {text}
        </Text>
        {note === null || note === '' ? null : (
          <Text role="caption" tone="secondary">
            {note}
          </Text>
        )}
        <Text role="caption" tone="secondary">
          {ageLabel}
        </Text>
      </View>
    </View>
  );
  const dot = unread ? (
    <View style={[DOT, { backgroundColor: theme.color.brand }]} {...UNSEEN} />
  ) : null;
  const picture = thumb === null ? null : <Thumb thumb={thumb} testID={`${testID}-thumb`} />;
  const tail =
    action === null && dot === null && picture === null ? null : (
      <View style={TAIL}>
        {picture}
        {action}
        {dot}
      </View>
    );
  const card: ViewStyle = crowded ? CARD_STACKED : CARD;
  /** What the card holds: the first part with the tail beside it, or the action under them. */
  const inCard = (first: ReactNode): ReactNode =>
    crowded ? (
      <>
        <View style={CARD_LINE}>
          {first}
          {dot === null && picture === null ? null : (
            <View style={TAIL}>
              {picture}
              {dot}
            </View>
          )}
        </View>
        <View style={ACTION_UNDER}>{action}</View>
      </>
    ) : (
      <>
        {first}
        {tail}
      </>
    );

  if (!isTarget) {
    return (
      <View style={UNDER}>
        <View style={[card, shadow, { backgroundColor: theme.color.surface }]} testID={testID}>
          {inCard(main('surface'))}
        </View>
      </View>
    );
  }
  // Avatars that print initials stand over the target, which keeps their room.
  const room = roomOfInitials(leading);
  const lettered = room !== null;
  /** The leading element, over the target, `left` from the start of the box round it. */
  const over = (left: number): ReactNode => (
    <OverTarget left={left}>
      <AvatarStackGroundContext.Provider value={groundFor(touch.hovered, touch.pressed)}>
        <LeadingElement leading={leading} />
      </AvatarStackGroundContext.Provider>
    </OverTarget>
  );
  if (action !== null) {
    // The link holds the leading element and the words; the action is its sibling in the card.
    return (
      <View style={UNDER}>
        <View style={[card, shadow, { backgroundColor: theme.color.surface }]}>
          {inCard(
            <View style={LINK_PART}>
              <Pressable
                role={role}
                {...follows}
                {...reports}
                label={name}
                hover="fill"
                feedback="fill"
                outset={ROW_OUTSET}
                testID={testID}
              >
                {({ hovered, pressed }) => (
                  <>
                    {lettered ? (
                      <TouchTold hovered={hovered} pressed={pressed} tell={tell} />
                    ) : null}
                    {main(groundFor(hovered, pressed), room)}
                  </>
                )}
              </Pressable>
              {lettered ? over(0) : null}
            </View>,
          )}
        </View>
      </View>
    );
  }
  const target = (
    <Pressable
      role={role}
      {...follows}
      {...reports}
      label={name}
      // A row card has a ground of its own, so it paints its fills itself and scales when pressed;
      // with an avatar over it, it is scaled from outside, so the two move as one.
      hover="none"
      feedback={lettered ? 'none' : 'move'}
      radius={radius.row}
      testID={testID}
    >
      {({ hovered, pressed }) => {
        const ground = groundFor(hovered, pressed);
        return (
          <>
            {lettered ? <TouchTold hovered={hovered} pressed={pressed} tell={tell} /> : null}
            <View style={[CARD, shadow, { backgroundColor: theme.color[ground] }]}>
              {main(ground, room)}
              {tail}
            </View>
          </>
        );
      }}
    </Pressable>
  );
  return (
    <View style={UNDER}>
      {lettered ? (
        <Animated.View style={press.style}>
          {target}
          {over(space.rowPadding)}
        </Animated.View>
      ) : (
        target
      )}
    </View>
  );
}
