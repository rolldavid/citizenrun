import { formatNumber } from '@citizenrun/shared';
import { createContext, isValidElement, useContext, useEffect, useState } from 'react';
import type { Dispatch, JSX, ReactElement, ReactNode, SetStateAction } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';
import Animated from 'react-native-reanimated';

import { elevationStyle } from '@/ui/elevation';
import { usePressMotion } from '@/ui/motion';
import { useTheme } from '@/ui/theme';
import { radius, size, space } from '@/ui/tokens';

import { Avatar, avatarInitials, avatarSide } from './avatar';
import { Button } from './button';
import { useActionUnder, useActionWraps, useCrowdedBeside, useLargerText } from './crowded-beside';
import type { AvatarProps } from './avatar';
import { FollowButton } from './follow-button';
import { HoverGroundContext } from './hover-ground';
import { Icon } from './icon';
import { Pressable } from './pressable';
import { ROW_OUTSET } from './row-room';
import { Text } from './text';
import { WordSpace } from './word-space';

export type ListRowProps = {
  /** C-Avatar, C-OfficeTile, C-IssueTile, C-Icon or C-Checkbox. */
  leading?: ReactNode;
  title: string;
  /** The lines a title beside an action may take; every line it needs without it. */
  titleLines?: number;
  /** After the title on its line: a handle in meta after a name. */
  titleSuffix?: ReactNode;
  /** A caption line: a string, cut at one line unless the text is larger, or C-Text nodes, drawn as given. */
  subtitle?: ReactNode;
  trailing?:
    | { kind: 'chevron' }
    /** A current setting. */
    | { kind: 'value'; text: string }
    | { kind: 'count'; value: number }
    /** A C-Tag: beside the words, or under them where the row cannot hold both on one line. */
    | { kind: 'tag'; node: ReactElement }
    /**
     * A small C-Button, C-FollowButton or C-Checkbox; never a C-Switch. With larger text, and in
     * a window narrower than a phone, a button goes under the words where the row cannot hold both
     * on one line, unless `beside` keeps it on the words' line.
     */
    | { kind: 'action'; node: ReactElement; beside?: boolean };
  /** A round dot at the right. */
  unread?: boolean;
  /** Default 'regular'. */
  size?: 'regular' | 'compact';
  /** Kept for its callers: a row draws no line under it in either form (D-907). */
  divider?: boolean;
  /** Default 'inCard': on the surface that holds it. 'floating': a row card standing alone in a list. */
  form?: 'inCard' | 'floating';
  onPress?: () => void;
  href?: string;
  /** The title in the danger color: a row that opens a destructive dialog. */
  destructive?: boolean;
  testID: string;
};

/**
 * What a row composed of other parts says, when its title and subtitle do not say all it prints: a
 * C-PersonRow puts the handle and the tag it draws into the name. Only the row right under it reads
 * it; the row's own parts see none.
 */
export const RowNameContext = createContext<string | null>(null);

/**
 * True: the row card right under it stands on the quiet fill it has under a pointer, because it is
 * the one a key opens. Its own parts see none.
 */
export const RowTintContext = createContext(false);

/** The words of a node that is a string, or one element around a string; null for anything else. */
function wordsOfNode(node: ReactNode): string | null {
  if (typeof node === 'string') {
    return node;
  }
  if (!isValidElement<{ children?: ReactNode }>(node)) {
    return null;
  }
  const inside = node.props.children;
  return typeof inside === 'string' ? inside : null;
}

const LEADING: ViewStyle = { marginRight: space.x3 };
const WORDS: ViewStyle = { flex: 1, minWidth: 0 };
// The words, then a tag: beside them where both fit on one line, and under them where they do not,
// so the words have the whole measure to wrap in and the tag never takes its width off them.
const TAGGED: ViewStyle = {
  flex: 1,
  minWidth: 0,
  flexDirection: 'row',
  flexWrap: 'wrap',
  alignItems: 'center',
  columnGap: space.x3,
  rowGap: space.x1,
};
const TAGGED_WORDS: ViewStyle = { flexGrow: 1, flexShrink: 1, minWidth: 0 };
const TITLE_LINE: ViewStyle = { flexDirection: 'row', alignItems: 'baseline', gap: space.x1 };
// Beside an action on a phone with larger text, what follows the title goes under it when the
// title's line cannot hold it whole.
const TITLE_LINE_WRAPS: ViewStyle = { ...TITLE_LINE, flexWrap: 'wrap' };
const TITLE: ViewStyle = { flexShrink: 1 };
// The dot and the trailing element: 8 between them, 12 from the words.
const TAIL: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  gap: space.x2,
  marginLeft: space.x3,
};
const DOT: ViewStyle = {
  width: size.unreadDot,
  height: size.unreadDot,
  borderRadius: radius.full,
};
// The action beside a link stands clear of the ring the link has with the keyboard's focus.
const LINK_TAIL: ViewStyle = { ...TAIL, marginLeft: space.x4 };
// The part of a row that is a link while its action is a target of its own.
// With larger text and in a very narrow window it reserves a leading tile and a readable name. When
// both targets cannot fit the action moves to the next line, still separate from the link.
const WITH_ACTION: ViewStyle = { flexWrap: 'wrap', justifyContent: 'flex-end', rowGap: space.x2 };
const LINK_PART: ViewStyle = {
  flexBasis: size.target * 4,
  flexGrow: 1,
  flexShrink: 1,
  minWidth: 0,
};
const LINK_LINE: ViewStyle = { flexDirection: 'row', alignItems: 'center' };
// Where a button beside the words would leave them a column too narrow to keep a word whole, the
// row is its words, then the button under them.
const STACKED: ViewStyle = { flexDirection: 'column', alignItems: 'stretch' };
const STACKED_LINE: ViewStyle = { flexDirection: 'row', alignItems: 'center' };
// A row, so the button stands at the end whatever its own alignment.
const ACTION_UNDER: ViewStyle = {
  marginTop: space.x2,
  flexDirection: 'row',
  justifyContent: 'flex-end',
};
// Over a target, from its top to its bottom, with what it holds at the middle of that height.
const OVER: ViewStyle = { position: 'absolute', top: 0, bottom: 0, justifyContent: 'center' };

/** The hover and the press of a row's target, as the row knows them outside that target. */
export type RowTouch = { hovered: boolean; pressed: boolean };

/** A row no pointer is on and nothing presses. */
export const UNTOUCHED: RowTouch = { hovered: false, pressed: false };

/**
 * Tells a row the state of its target, from inside that target, so what the row draws outside it
 * follows the same hover and the same press. It draws nothing.
 */
export function TouchTold({
  hovered,
  pressed,
  tell,
}: RowTouch & { tell: Dispatch<SetStateAction<RowTouch>> }): null {
  useEffect(() => {
    tell((known) =>
      known.hovered === hovered && known.pressed === pressed ? known : { hovered, pressed },
    );
  }, [hovered, pressed, tell]);
  return null;
}

/**
 * What a row draws over its target and not in it: an avatar that prints initials. The initials are
 * for the eye alone, and text inside a link or a button belongs in its name, so the target keeps
 * the avatar's room, empty, and the avatar lies over that room, `left` from the start of the box
 * round the target and at the middle of its height. It takes no press, so the target under it
 * does, and no screen reader meets it.
 */
export function OverTarget({ left, children }: { left: number; children: ReactNode }): JSX.Element {
  return (
    <View
      style={[OVER, { left }]}
      pointerEvents="none"
      aria-hidden={true}
      accessibilityElementsHidden={true}
      importantForAccessibility="no-hide-descendants"
    >
      {children}
    </View>
  );
}

/** True for a leading element that is a decorative avatar with no photo and initials to print. */
export function printsInitials(leading: ReactNode): leading is ReactElement<AvatarProps> {
  if (!isValidElement<AvatarProps>(leading) || leading.type !== Avatar) {
    return false;
  }
  const { image, name, handle, decorative } = leading.props;
  return decorative === true && image === null && avatarInitials(name, handle) !== '';
}

/**
 * True for an action that prints a label: a C-Button or a C-FollowButton. A checkbox, or an icon
 * alone, is no wider than a target and keeps its place beside the words.
 */
function printsLabel(action: ReactElement | null): boolean {
  return action !== null && (action.type === Button || action.type === FollowButton);
}

/** C-ListRow, with the name a composing row gave it through `RowNameContext`, or null. */
function ListRowParts({
  leading,
  title,
  titleLines,
  titleSuffix,
  subtitle,
  trailing,
  unread = false,
  size: sizeName = 'regular',
  form = 'inCard',
  onPress,
  href,
  destructive = false,
  testID,
  given,
  tinted,
}: ListRowProps & { given: string | null; tinted: boolean }): JSX.Element {
  const theme = useTheme();
  const { t, i18n } = useTranslation('common');
  // A row card that draws an avatar over its target moves as one with it when pressed.
  const [touch, tell] = useState(UNTOUCHED);
  const press = usePressMotion('control', touch.pressed);
  const least = sizeName === 'compact' ? size.listRowCompact : size.listRowMin;
  const floating = form === 'floating';
  const frame: ViewStyle = {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: least,
    paddingVertical: space.x2,
    ...(floating
      ? {
          paddingHorizontal: space.rowPadding,
          borderRadius: radius.row,
          ...elevationStyle(theme.name, 'raised'),
        }
      : {}),
  };
  /** A row card's own ground: it fills itself under a pointer and while pressed. */
  const groundOf = (hovered: boolean, pressed: boolean): ViewStyle | null =>
    floating
      ? {
          backgroundColor: pressed
            ? theme.color.pressedBg
            : hovered || tinted
              ? theme.color.hoverBg
              : theme.color.surface,
        }
      : null;

  // What stands after the title on its line is part of what the row says, where it is plain words.
  const suffix = wordsOfNode(titleSuffix);
  const titled = suffix === null ? title : `${title} ${suffix}`;
  const worded = given ?? (typeof subtitle === 'string' ? `${titled}. ${subtitle}` : titled);
  // A setting or a count printed at the row's end is part of what the row says.
  const printed =
    trailing?.kind === 'value'
      ? trailing.text
      : trailing?.kind === 'count'
        ? formatNumber(trailing.value, i18n.language)
        : null;
  const said = printed === null ? worded : `${worded}. ${printed}`;
  const name = unread ? t('ui.row.unread', { label: said }) : said;
  const action = trailing?.kind === 'action' ? trailing.node : null;
  const tag = trailing?.kind === 'tag' ? trailing.node : null;
  const crowded = useCrowdedBeside(action !== null);
  // On a narrow screen with larger text a button goes under the words, at the row's end.
  const beside = trailing?.kind === 'action' && trailing.beside === true;
  const under = useActionUnder(printsLabel(action) && !beside);
  const wraps = useActionWraps() && !under && !beside;
  const outer: ViewStyle = under ? { ...frame, ...STACKED } : frame;
  // With larger text what follows the title goes under it too where the line cannot hold both.
  const larger = useLargerText();
  const titleWraps = crowded || larger;
  // An avatar that prints initials stands over the row's target; the target keeps its room.
  const initialed = printsInitials(leading) ? leading : null;
  const side = initialed === null ? 0 : avatarSide(initialed.props.size);
  const room = initialed === null ? leading : <View style={{ width: side, height: side }} />;

  // An action takes its width off the words, so beside one the title is not cut unless the caller
  // says at how many lines: it wraps and the row grows with it. Any other row cuts a long title at two lines and a caption at one, and
  // neither where the text is larger: at 130% no text is cut.
  const cutAt = action === null ? 2 : titleLines;
  const titleText = (
    <Text
      role="label"
      tone={destructive ? 'danger' : 'primary'}
      {...(cutAt !== undefined && !larger ? { numberOfLines: cutAt } : {})}
    >
      {title}
    </Text>
  );
  const words = (
    <View style={tag === null ? WORDS : TAGGED_WORDS}>
      {titleSuffix === undefined ? (
        titleText
      ) : (
        <View style={titleWraps ? TITLE_LINE_WRAPS : TITLE_LINE}>
          <View style={TITLE}>{titleText}</View>
          <WordSpace />
          {titleSuffix}
        </View>
      )}
      {typeof subtitle === 'string' ? (
        <>
          <WordSpace />
          <Text role="caption" tone="secondary" {...(larger ? {} : { numberOfLines: 1 })}>
            {subtitle}
          </Text>
        </>
      ) : (
        subtitle
      )}
      {/* The setting or the count stands after the words, in the tail. */}
      {printed === null ? null : <WordSpace />}
    </View>
  );
  /**
   * The leading element and the words, with a tag in the words' own row; `onFill` while the row
   * shows its hover or pressed fill. `lead` is what stands at the start: the leading element, or
   * inside a target the empty room of an avatar that lies over it.
   */
  const body = (onFill: boolean, lead: ReactNode = leading): ReactNode => (
    <>
      {lead === undefined ? null : (
        <View style={LEADING}>
          <HoverGroundContext.Provider value={onFill}>{lead}</HoverGroundContext.Provider>
        </View>
      )}
      {tag === null ? (
        words
      ) : (
        <View style={TAGGED}>
          {words}
          <View>
            <WordSpace />
            {tag}
          </View>
        </View>
      )}
    </>
  );
  const dot = unread ? (
    <View
      style={[DOT, { backgroundColor: theme.color.brand }]}
      aria-hidden={true}
      accessibilityElementsHidden={true}
      importantForAccessibility="no-hide-descendants"
    />
  ) : null;
  // A tag stands with the words, so it is no part of the tail.
  const last =
    trailing === undefined || trailing.kind === 'tag' ? null : trailing.kind === 'chevron' ? (
      <Icon name="chevronRight" size="medium" tone="secondary" />
    ) : trailing.kind === 'value' ? (
      <Text role="caption" tone="secondary">
        {trailing.text}
      </Text>
    ) : trailing.kind === 'count' ? (
      <Text role="label" tabular={true}>
        {printed}
      </Text>
    ) : (
      trailing.node
    );

  if (href !== undefined && action !== null) {
    // The link holds the leading element, the words and the dot; the action is its sibling, so a
    // press on one never reaches the other.
    return (
      <View style={[outer, wraps ? WITH_ACTION : null, groundOf(false, false)]}>
        <View style={under ? null : LINK_PART}>
          <Pressable
            role="link"
            href={href}
            {...(onPress === undefined ? {} : { onPress })}
            label={name}
            hover="fill"
            feedback="fill"
            outset={ROW_OUTSET}
            // The link's line stands inside the row's padding: its target reaches up to a full one.
            drawn={{ width: size.target, height: least - space.x2 * 2 }}
            testID={testID}
          >
            {({ hovered, pressed }) => (
              <View style={[LINK_LINE, { minHeight: least - space.x2 * 2 }]}>
                {body(hovered || pressed || tinted, room)}
                {dot === null ? null : <View style={TAIL}>{dot}</View>}
              </View>
            )}
          </Pressable>
          {initialed === null ? null : <OverTarget left={0}>{initialed}</OverTarget>}
        </View>
        <View style={under ? ACTION_UNDER : LINK_TAIL}>{action}</View>
      </View>
    );
  }

  const tail =
    dot === null && last === null ? null : (
      <View style={TAIL}>
        {dot}
        {last}
      </View>
    );

  if (under) {
    return (
      <View style={[outer, groundOf(false, false)]} testID={testID}>
        <View style={STACKED_LINE}>
          {body(false)}
          {dot === null ? null : <View style={TAIL}>{dot}</View>}
        </View>
        <View style={ACTION_UNDER}>{action}</View>
      </View>
    );
  }
  if (action !== null || (href === undefined && onPress === undefined)) {
    return (
      <View style={[frame, groundOf(false, false)]} testID={testID}>
        {body(false)}
        {tail}
      </View>
    );
  }
  // With an avatar over it, a row card is moved from outside its target, so the two move as one.
  const movedFromOutside = floating && initialed !== null;
  const target = (
    <Pressable
      role={href === undefined ? 'button' : 'link'}
      {...(href === undefined ? {} : { href })}
      {...(onPress === undefined ? {} : { onPress })}
      label={name}
      // A row card has a ground of its own, so it paints its fills itself and moves when pressed.
      hover={floating ? 'none' : 'fill'}
      feedback={floating ? (movedFromOutside ? 'none' : 'move') : 'fill'}
      // Inside a card its words stand on the card's own edge, and the fill reaches a little past them.
      {...(floating ? { radius: radius.row } : { outset: ROW_OUTSET })}
      testID={testID}
    >
      {({ hovered, pressed }) => (
        <>
          {movedFromOutside ? <TouchTold hovered={hovered} pressed={pressed} tell={tell} /> : null}
          <View style={[frame, groundOf(hovered, pressed)]}>
            {body(hovered || pressed || tinted, room)}
            {tail}
          </View>
        </>
      )}
    </Pressable>
  );
  if (initialed === null) {
    return target;
  }
  if (floating) {
    return (
      <Animated.View style={press.style}>
        {target}
        <OverTarget left={space.rowPadding}>{initialed}</OverTarget>
      </Animated.View>
    );
  }
  return (
    <View>
      {target}
      <OverTarget left={0}>{initialed}</OverTarget>
    </View>
  );
}

/**
 * C-ListRow: the row of every list. A leading element, a title over one caption line, and one
 * trailing element. A trailing tag goes under the words where the row is too narrow to hold both
 * on one line, and the row grows with it. Beside a trailing action the title is never cut, and on
 * a narrow screen with larger text a button stands under the words, at the row's end. An
 * avatar's initials are drawn over the row's target and never in it, so the target's name holds
 * every word in it. Standing alone in a list it is a row card, a raised
 * surface with rounded corners; inside a card or a sheet it stands on that surface. No line is
 * drawn under it in either form. With `onPress` or `href` the whole row is one target that fills
 * under a pointer and while pressed. A row whose trailing element is an action is a target only
 * with `href`, and then the action stands beside the link, never inside it.
 */
export function ListRow(props: ListRowProps): JSX.Element {
  const given = useContext(RowNameContext);
  const tinted = useContext(RowTintContext);
  return (
    <RowNameContext.Provider value={null}>
      <RowTintContext.Provider value={false}>
        <ListRowParts {...props} given={given} tinted={tinted} />
      </RowTintContext.Provider>
    </RowNameContext.Provider>
  );
}
