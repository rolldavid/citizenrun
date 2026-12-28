import { LIMITS, formatNumber } from '@citizenrun/shared';
import { useRef, useState } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { HostInstance, ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { CommentEntry, PostData } from '@/features/post/view-models/post.types';
import { useScreenFocused } from '@/lib/navigation';
import { Avatar } from '@/ui/components/avatar';
import { CommentRow } from '@/ui/components/comment-row';
import { useKept, useKeptFocus } from '@/ui/components/kept-text';
import { LazyComposer } from '@/ui/components/lazy-media-input';
import { ListRow } from '@/ui/components/list-row';
import { Notice } from '@/ui/components/notice';
import { OfficeTile } from '@/ui/components/office-tile';
import { Pressable } from '@/ui/components/pressable';
import { SectionHeader } from '@/ui/components/section-header';
import { Text } from '@/ui/components/text';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useTheme } from '@/ui/theme';
import { radius, rule, size, space } from '@/ui/tokens';

import type { MenuAnchor } from './post-menus';
import { presentComment } from './present-comment';
import type { CommentItem } from './present-comment';
import { errorSentence, usePostT, usePresentContext } from './use-post-t';

const NONE: ViewStyle = { paddingVertical: space.x2 };
const SIGN_IN: ViewStyle = { paddingTop: space.x3 };
const SIGN_IN_BAR: ViewStyle = { borderTopWidth: rule.hairline };
// The section starts under the card or the tags with the room a section keeps above its head.
const HEADING: ViewStyle = { paddingTop: space.x6 };
const ERROR: ViewStyle = { paddingBottom: space.x2 };

/** Nothing is typed in a composer that is closed. */
function nothing(): void {
  // Comments are closed.
}

type CommentListRowProps = {
  item: CommentItem;
  data: PostData;
  onOpenMenu: (entry: CommentEntry, anchor: MenuAnchor) => void;
};

/** The comment itself, which opens its menu at the box that holds it. */
function CommentBody({
  item,
  data,
  onOpenMenu,
  anchor,
}: CommentListRowProps & { anchor: MenuAnchor }): JSX.Element {
  const { t } = usePostT();
  const ctx = usePresentContext();
  const { entry } = item;
  const { composer } = data;
  return (
    <CommentRow
      {...presentComment(entry, t, ctx, {
        isReply: item.isReply,
        onOpenMenu: () => {
          onOpenMenu(entry, anchor);
        },
        onReply:
          composer.mode === 'open'
            ? () => {
                composer.onReply(entry.comment.id);
              }
            : null,
        repliesToggle: item.moreReplies,
      })}
    />
  );
}

/**
 * One row of the comment list. The row is its own menu's anchor, so the menu of a comment opens
 * beside that comment.
 */
export function CommentListRow(props: CommentListRowProps): JSX.Element {
  const row = useRef<HostInstance | null>(null);
  return (
    <View ref={row} collapsable={false}>
      <CommentBody {...props} anchor={row} />
    </View>
  );
}

/** The posts tags, one row each: an office by its tile, a person or an account by an avatar. */
export function TagRows({ tags }: { tags: PostData['tags'] }): JSX.Element | null {
  if (tags.length === 0) {
    return null;
  }
  return (
    <View>
      {tags.map(({ tag, href }) => (
        <ListRow
          key={`${tag.targetType}:${tag.id}`}
          size="compact"
          leading={
            tag.targetType === 'office' ? (
              // A tag names its office and not the office's kind: the plain tile.
              <OfficeTile illustration={null} icon="pin" size="sm" decorative={true} />
            ) : (
              <Avatar
                size="xs"
                image={null}
                name={tag.label}
                handle={tag.handle}
                decorative={true}
              />
            )
          }
          title={tag.label}
          trailing={{ kind: 'chevron' }}
          href={href}
          testID={`post.tag-row-${tag.targetType}`}
        />
      ))}
    </View>
  );
}

const CHIPS: ViewStyle = {
  flexDirection: 'row',
  flexWrap: 'wrap',
  columnGap: space.x2,
  paddingBottom: space.x2,
};
const CHIP_ROOM: ViewStyle = { minHeight: size.target, justifyContent: 'center' };
const CHIP: ViewStyle = {
  borderRadius: radius.full,
  paddingVertical: space.x1,
  paddingHorizontal: space.x3,
};

/** The post's tags as small chips, where a pane has no height for a row each: links to their pages. */
export function TagChips({ tags }: { tags: PostData['tags'] }): JSX.Element | null {
  const theme = useTheme();
  if (tags.length === 0) {
    return null;
  }
  return (
    <View style={CHIPS}>
      {tags.map(({ tag, href }) => (
        <Pressable
          key={`${tag.targetType}:${tag.id}`}
          role="link"
          href={href}
          label={tag.label}
          radius={radius.full}
          testID={`post.tag-row-${tag.targetType}`}
        >
          <View style={CHIP_ROOM}>
            <View style={[CHIP, { backgroundColor: theme.color.tintBlue }]}>
              <Text role="meta" tone="onTintBlue" numberOfLines={1}>
                {tag.label}
              </Text>
            </View>
          </View>
        </Pressable>
      ))}
    </View>
  );
}

/** The heading of the comments with their count, and one line where there are none yet. */
export function CommentsHeading({ data }: { data: PostData }): JSX.Element {
  const { t, locale } = usePostT();
  const { comments } = data.entry.post.counts;
  const empty = data.comments.items.length === 0 && data.comments.status === 'end';
  return (
    <View style={HEADING}>
      <SectionHeader
        label={t('post:comments.title')}
        // The line under the heading says that there is none.
        {...(comments === 0
          ? {}
          : {
              trailing: (
                <Text role="meta" tone="secondary" tabular={true} testID="post.comment-count">
                  {formatNumber(comments, locale)}
                </Text>
              ),
            })}
      />
      {empty && data.composer.mode !== 'closed' ? (
        <View style={NONE}>
          <Text role="body" tone="secondary" testID="post.no-comments">
            {t('post:comments.none')}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

// As wide as its words, and so are its press target and its focus ring.
const ASK: ViewStyle = { alignItems: 'flex-start' };

/**
 * The line that asks a visitor for an account, in place, where a comment would be written. As a bar
 * it stands at the foot of the screen or of the pane, over a soft rule and clear of the bottom inset.
 * In the list it is the last line under the comments: a public page on the web keeps its one bar for
 * the public footer.
 */
export function SignInLine({
  onPress,
  place,
  ground = 'page',
}: {
  onPress: () => void;
  place: 'bar' | 'list';
  /** What the bar stands on. */
  ground?: 'page' | 'surface';
}): JSX.Element {
  const { t } = usePostT();
  const theme = useTheme();
  const layout = useBreakpoint();
  const insets = useSafeAreaInsets();
  const words = t('post:comments.signIn');
  return (
    <View
      style={[
        SIGN_IN,
        ASK,
        // The line keeps the gutter wherever it stands.
        { paddingHorizontal: layout.gutter },
        place === 'bar'
          ? [
              SIGN_IN_BAR,
              {
                // The bar keeps the room under it that the composer's bar keeps.
                paddingBottom: space.x3 + insets.bottom,
                borderTopColor: theme.color.ruleSoft,
                backgroundColor: ground === 'page' ? theme.color.bg : theme.color.surface,
              },
            ]
          : null,
      ]}
    >
      <Pressable
        role="button"
        label={words}
        onPress={onPress}
        feedback="none"
        hover="none"
        radius={radius.small}
        testID="post.sign-in"
      >
        {({ hovered, focused }) => {
          const thick = hovered || focused;
          return (
            <View
              style={{
                borderBottomWidth: thick ? rule.underlineHover : rule.underline,
                borderBottomColor: theme.color.linkText,
                // The room the thicker underline takes, so nothing moves when it thickens.
                marginBottom: thick ? 0 : rule.underlineHover - rule.underline,
              }}
            >
              <Text role="caption" tone="secondary">
                {words}
              </Text>
            </View>
          );
        }}
      </Pressable>
    </View>
  );
}

/**
 * Where a comment is written. What is typed stays on this post's screen: it leaves in the one call
 * that sends it and is dropped when the comment is accepted. A refusal is said above the field.
 * Under a removed post the bar says comments are closed, and a visitor is asked to sign in.
 */
export function PostComposer({
  data,
  ground = 'page',
}: {
  data: PostData;
  /** What the post stands on. */
  ground?: 'page' | 'surface';
}): JSX.Element {
  const { t } = usePostT();
  const layout = useBreakpoint();
  const { composer } = data;
  const inFront = useScreenFocused();
  // The field of a page drawn anew takes the focus the last one had as it went.
  const [value, setValue] = useKept('comment', () => '');
  const { hadFocus, onFocusChange } = useKeptFocus('comment');
  // The field is cleared each time a comment is accepted.
  const [sent, setSent] = useState(composer.sentCount);
  if (composer.sentCount !== sent) {
    setSent(composer.sentCount);
    if (composer.sentCount > sent) {
      setValue('');
    }
  }

  if (composer.mode === 'signedOut') {
    return <SignInLine onPress={composer.onAskToComment} place="bar" ground={ground} />;
  }

  const closed = composer.mode === 'closed';
  const asked = !closed && inFront && composer.focusAsked ? composer.takeFocus : null;
  const { replyingTo } = composer;
  return (
    <View>
      {composer.errorCode === null || closed ? null : (
        <View style={[ERROR, { paddingHorizontal: layout.gutter }]}>
          <Notice
            kind="error"
            text={errorSentence(composer.errorCode, t)}
            testID="post.comment-error"
          />
        </View>
      )}
      <LazyComposer
        value={closed ? '' : value}
        onChangeText={closed ? nothing : setValue}
        onSend={() => {
          composer.onSend(value);
        }}
        placeholder={t('post:comments.placeholder')}
        canSend={!closed && value.trim() !== '' && !composer.sending}
        busy={composer.sending}
        maxLength={LIMITS.commentChars}
        replyingTo={
          closed || replyingTo === null
            ? null
            : {
                text: t('post:comment.replyingTo', { handle: replyingTo.handle }),
                onCancel: composer.onCancelReply,
              }
        }
        closedText={closed ? t('post:comments.closed') : null}
        // A page that still stands under sign-in waits until it is in front.
        takeFocus={asked ?? hadFocus}
        onFocusChange={onFocusChange}
        ground={ground}
        testID="post.comment"
      />
    </View>
  );
}
