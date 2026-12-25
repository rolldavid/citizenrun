import { typeRoles } from '@citizenrun/shared';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { AccessibilityActionEvent, ViewStyle } from 'react-native';

import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useTheme } from '@/ui/theme';
import { radius, size, space } from '@/ui/tokens';

import { Avatar } from './avatar';
import { IconButton } from './icon-button';
import { Link } from './link';
import { LinkifiedText } from './linkified-text';
import { Pressable } from './pressable';
import { Text } from './text';

export type CommentRowProps = {
  author: {
    image: { key: string; url: string } | null;
    name: string | null;
    handle: string;
    href: string;
  };
  /** What the person wrote; null where it is not shown. */
  body: string | null;
  /** 'pending': the author's own, waiting for review. 'held' and 'removed' draw `statusText` alone. */
  status: 'live' | 'pending' | 'held' | 'removed';
  /** "Waiting for review. Only you can see it.", "Held for review. Only you can see this." */
  statusText: string | null;
  /** "3 h" */
  ageLabel: string;
  /** A reply to a comment: one level, never more. */
  isReply: boolean;
  onReply: (() => void) | null;
  /** The word for answering: needed with `onReply`. */
  replyLabel?: string;
  /** "View 3 more replies" */
  repliesToggle?: { label: string; onPress: () => void } | null;
  onOpenMenu: (() => void) | null;
  testID: string;
};

/** A handle as it is written. */
const AT = '@';

const ROW: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'flex-start',
  gap: space.x3,
  paddingVertical: space.x2,
};
// A reply stands in by the width of a comment's avatar and a little more: one level, and no more.
const REPLY: ViewStyle = { paddingLeft: size.avatar.sm + space.x2 };
const WORDS: ViewStyle = { flex: 1, minWidth: 0 };
const AUTHOR: ViewStyle = { flexDirection: 'row', alignItems: 'baseline', gap: space.x1 };
const NAME: ViewStyle = { flexShrink: 1 };
// The handle takes the room the name leaves, and is cut short before the name is.
const HANDLE: ViewStyle = { flex: 1, minWidth: 0 };
/**
 * The avatar's place, from the author's link: the picture is part of the link's target, which is as
 * high as the smallest one there. The name alone has no such room: the words stand right under it,
 * and the row above ends right over it. A target may not reach over either.
 */
function overAvatar(side: number): ViewStyle {
  return {
    position: 'absolute',
    top: -space.x2,
    left: -(side + space.x3),
    width: size.target,
    height: size.target,
  };
}
const UNDER: ViewStyle = { marginTop: space.x1 };
const META: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  gap: space.x3,
  marginTop: space.x1,
};
const STARTS: ViewStyle = { alignSelf: 'flex-start' };

/**
 * C-CommentRow: a comment, or a reply to one. A round avatar, the author's name with the handle
 * after it as a link to their page, what they wrote with its https links made links, then one quiet
 * line with the age and the word that answers. A reply has a smaller avatar and stands in once;
 * nothing nests further. The author's own comment that waits for review shows its text with the
 * reason under it. A held or a removed comment is one quiet line, and never its text. A comment has
 * no like count. The row is one group, and answering and its menu are its actions.
 */
export function CommentRow({
  author,
  body,
  status,
  statusText,
  ageLabel,
  isReply,
  onReply,
  replyLabel,
  repliesToggle = null,
  onOpenMenu,
  testID,
}: CommentRowProps): JSX.Element {
  const theme = useTheme();
  const layout = useBreakpoint();
  const { t } = useTranslation('common');

  if (__DEV__ && onReply !== null && replyLabel === undefined) {
    throw new Error('A comment that can be answered needs the word that answers it.');
  }

  const frame = [ROW, isReply ? REPLY : null];
  if (status === 'held' || status === 'removed') {
    return (
      <View style={frame} role="group" testID={testID}>
        <Text role="caption" tone="secondary">
          {statusText ?? ''}
        </Text>
      </View>
    );
  }

  const handle = AT + author.handle;
  // One line of the small words at the text size in use: what their press targets are drawn as high as.
  const line = typeRoles.caption.lineHeight * theme.textScale * layout.fontScale;
  const small = { drawn: { width: size.target, height: line }, radius: radius.small };
  const more = t('ui.more');
  const reply = onReply === null || replyLabel === undefined ? null : { onReply, replyLabel };
  const actions = [
    ...(reply === null ? [] : [{ name: 'reply', label: reply.replyLabel }]),
    ...(onOpenMenu === null ? [] : [{ name: 'menu', label: more }]),
  ];

  return (
    <View
      style={frame}
      role="group"
      testID={testID}
      {...(actions.length === 0
        ? {}
        : {
            accessibilityActions: actions,
            onAccessibilityAction: (event: AccessibilityActionEvent): void => {
              if (event.nativeEvent.actionName === 'reply') reply?.onReply();
              if (event.nativeEvent.actionName === 'menu') onOpenMenu?.();
            },
          })}
    >
      {/* The name is printed beside it. */}
      <Avatar
        size={isReply ? 'xs' : 'sm'}
        image={author.image}
        name={author.name}
        handle={author.handle}
        decorative={true}
      />
      <View style={WORDS}>
        <Link
          href={author.href}
          variant="bare"
          label={author.name === null ? handle : `${author.name}. ${handle}`}
          testID={`${testID}-author`}
        >
          <View style={overAvatar(size.avatar[isReply ? 'xs' : 'sm'])} />
          {author.name === null ? (
            <Text role="label" numberOfLines={1}>
              {handle}
            </Text>
          ) : (
            <View style={AUTHOR}>
              <View style={NAME}>
                <Text role="label" numberOfLines={1}>
                  {author.name}
                </Text>
              </View>
              <View style={HANDLE}>
                <Text role="meta" tone="secondary" numberOfLines={1}>
                  {handle}
                </Text>
              </View>
            </View>
          )}
        </Link>
        {body === null ? null : <LinkifiedText text={body} role="body" testID={`${testID}-body`} />}
        {status === 'pending' && statusText !== null ? (
          <View style={UNDER}>
            <Text role="caption" tone="secondary">
              {statusText}
            </Text>
          </View>
        ) : null}
        <View style={META}>
          <Text role="caption" tone="secondary">
            {ageLabel}
          </Text>
          {reply === null ? null : (
            <Pressable
              role="button"
              label={reply.replyLabel}
              onPress={reply.onReply}
              testID={`${testID}-reply`}
              {...small}
            >
              <Text role="caption" tone="secondary">
                {reply.replyLabel}
              </Text>
            </Pressable>
          )}
        </View>
        {repliesToggle === null ? null : (
          <View style={[STARTS, UNDER]}>
            <Pressable
              role="button"
              label={repliesToggle.label}
              onPress={repliesToggle.onPress}
              testID={`${testID}-replies`}
              {...small}
            >
              <Text role="caption" tone="secondary">
                {repliesToggle.label}
              </Text>
            </Pressable>
          </View>
        )}
      </View>
      {onOpenMenu === null ? null : (
        <IconButton
          icon="more"
          variant="plain"
          size="sm"
          label={more}
          onPress={onOpenMenu}
          testID={`${testID}-menu`}
        />
      )}
    </View>
  );
}
