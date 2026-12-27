import { typeRoles } from '@citizenrun/shared';
import { useRecyclingState } from '@shopify/flash-list';
import { useCallback } from 'react';
import type { JSX, ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { playHaptic } from '@/ui/haptic';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useTheme } from '@/ui/theme';
import { size } from '@/ui/tokens';

import { ActionRow } from './action-row';
import type { ActionRowProps } from './action-row';
import { Avatar } from './avatar';
import { CardShell } from './card-shell';
import { Pressable } from './pressable';
import { LinkifiedText } from './linkified-text';
import { ListRow } from './list-row';
import { OfficeTile } from './office-tile';
import type { RepostHeaderProps } from './repost-header';
import { Text } from './text';

export type PostCardProps = {
  author: {
    image: { key: string; url: string } | null;
    name: string | null;
    handle: string;
    href: string;
  };
  /** "Running for City Council, Ward 3", a place, or null. */
  context: string | null;
  /** A C-MediaCarousel, a C-VideoPlayer or a C-PostStateBlock. */
  media: ReactElement;
  /** The media's width over its height, where it is not the shared 4:5. */
  mediaRatio?: number;
  /** How many photos a carousel in `media` holds; without it no dots are drawn. */
  pages?: number;
  /** The post page; null on the post page itself. */
  href: string | null;
  /** Called when the box or the author's header link is activated, before either is followed. */
  onOpen?: () => void;
  onOpenAuthor?: () => void;
  /** Null while the post is processing: no action row is drawn (D-642). */
  actions: Extract<ActionRowProps, { kind: 'post' }> | null;
  caption: string | null;
  /** 2 in the feed; without it the whole caption is drawn. */
  captionLines?: number;
  taggedOffice: { illustration: string | null; title: string; href: string } | null;
  /** "and 2 more tags" */
  moreTagsLabel: string | null;
  /** "View all 12 comments" */
  commentsLabel: string | null;
  /** How long ago it was posted, in words. */
  ageLabel: string;
  /** The line over a repost, above the header. */
  repost?: RepostHeaderProps | null;
  /** A single reposter's note, drawn as the first meta row; a collapsed group has none (PC6A-33). */
  note?: { handle: string; text: string } | null;
  onOpenMenu: () => void;
  itemKey: string;
  testID: string;
};

/** A handle as it is written. */
const AT = '@';
/** Between two facts on one line. */
const DOT = ' · ';
/** The lines a sharer's note shows in the feed before the word that draws the rest (PC6A-33). */
export const NOTE_LINES = 3;

// The word over the line, and a tagged office's row, may end their targets right over it. Under it are
// the card's edge and the gap to the next card, so the target takes all it lacks there.
const COMMENTS_ROOM = { top: 0 };
const LAST_LINE: ViewStyle = { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center' };

export type PostCaptionProps = {
  handle: string;
  text: string;
  lines: number | undefined;
  resetKey: string;
  testID: string;
};

/**
 * What a person wrote under a post: their handle, then the words, with their links. A sharer's
 * note under a card is drawn the same way. For the two cards alone: it is not in `@/ui`.
 */
export function PostCaption({
  handle,
  text,
  lines,
  resetKey,
  testID,
}: PostCaptionProps): JSX.Element {
  const { t } = useTranslation('common');
  return (
    <LinkifiedText
      role="body"
      prefix={<Text role="bodyStrong">{AT + handle}</Text>}
      text={text}
      {...(lines === undefined ? {} : { numberOfLines: lines })}
      moreLabel={t('ui.post.more')}
      resetKey={resetKey}
      testID={testID}
    />
  );
}

/**
 * C-PostCard: a post in the feed and at the top of its own page. One C-CardShell with the post's
 * media in the box, the post's action row and its meta rows: the caption, the office it tags, and
 * one line with the comments and the age. The header is the author: the name, then the handle and
 * what they are doing on one line; an author with no name is known by the handle alone, and nothing
 * repeats it. A double tap on the media likes and never takes a like back. A post that is not live
 * yet draws no action row. Nothing is ever drawn over the media. A repost has its one line above
 * the header, and a single reposter's note is the first meta row, drawn as a caption is.
 */
export function PostCard({
  author,
  context,
  media,
  mediaRatio,
  pages = 1,
  href,
  onOpen,
  onOpenAuthor,
  actions,
  caption,
  captionLines,
  taggedOffice,
  moreTagsLabel,
  commentsLabel,
  ageLabel,
  repost,
  note,
  onOpenMenu,
  itemKey,
  testID,
}: PostCardProps): JSX.Element {
  // The dots follow the carousel; another post in the cell starts at its first page (D-178).
  const [index, setIndex] = useRecyclingState(0, [itemKey]);
  const onPage = useCallback(
    (next: number): void => {
      // The dots change nothing a list lays out.
      setIndex(next, true);
    },
    [setIndex],
  );
  const theme = useTheme();
  const layout = useBreakpoint();
  // One line of the comments' words at the text size in use: what their target is drawn as high as.
  const line = typeRoles.caption.lineHeight * theme.textScale * layout.fontScale;
  const handle = AT + author.handle;
  const named = author.name !== null;
  // Under a name: the handle, then the context. Under a handle: the context alone.
  const subtitle =
    !named && context === null ? null : (
      <Text role="caption" tone="secondary" numberOfLines={1}>
        {named ? <Text role="meta">{handle}</Text> : null}
        {context === null ? null : named ? DOT + context : context}
      </Text>
    );
  const age = (
    <Text role="caption" tone="secondary" testID={`${testID}-age-live`}>
      {ageLabel}
    </Text>
  );
  const comments =
    commentsLabel === null ? null : (
      <Text role="caption" tone="secondary">
        {commentsLabel}
      </Text>
    );

  return (
    <CardShell
      {...(repost === undefined ? {} : { repost })}
      header={{
        leading: (
          <Avatar
            size="sm"
            image={author.image}
            name={author.name}
            handle={author.handle}
            decorative={true}
          />
        ),
        title: author.name ?? handle,
        titleHref: author.href,
        ...(onOpenAuthor === undefined ? {} : { onOpenTitle: onOpenAuthor }),
        subtitle,
        onOpenMenu,
      }}
      box={{
        kind: 'media',
        media,
        ...(mediaRatio === undefined ? {} : { ratio: mediaRatio }),
        onPage,
      }}
      {...(href === null ? {} : { href })}
      {...(onOpen === undefined ? {} : { onOpen })}
      {...(actions === null
        ? {}
        : {
            onDoubleTap: () => {
              // A double tap likes; it never takes a like back.
              if (!actions.liked) {
                actions.onToggleLike();
                playHaptic('light');
              }
            },
          })}
      actions={actions === null ? null : <ActionRow {...actions} page={{ count: pages, index }} />}
      meta={
        <>
          {note === undefined || note === null ? null : (
            <PostCaption
              handle={note.handle}
              text={note.text}
              lines={NOTE_LINES}
              resetKey={itemKey}
              testID={`${testID}-note`}
            />
          )}
          {caption === null ? null : (
            <PostCaption
              handle={author.handle}
              text={caption}
              lines={captionLines}
              resetKey={itemKey}
              testID={`${testID}-caption`}
            />
          )}
          {taggedOffice === null ? (
            moreTagsLabel === null ? null : (
              <Text role="caption" tone="secondary">
                {moreTagsLabel}
              </Text>
            )
          ) : (
            <ListRow
              size="compact"
              leading={
                // A tag names no office type: the pin stands where the type's glyph would.
                <OfficeTile
                  illustration={taggedOffice.illustration}
                  {...(taggedOffice.illustration === null ? { icon: 'pin' } : {})}
                  size="sm"
                />
              }
              title={taggedOffice.title}
              {...(moreTagsLabel === null ? {} : { subtitle: moreTagsLabel })}
              trailing={{ kind: 'chevron' }}
              href={taggedOffice.href}
              divider={false}
              testID={`${testID}-office`}
            />
          )}
          {comments === null ? (
            age
          ) : (
            <View style={LAST_LINE}>
              {href === null ? (
                comments
              ) : (
                <Pressable
                  role="link"
                  feedback="none"
                  hover="none"
                  {...(onOpen === undefined ? {} : { onPress: onOpen })}
                  href={href}
                  label={commentsLabel ?? ''}
                  drawn={{ width: size.target, height: line }}
                  room={COMMENTS_ROOM}
                  testID={`${testID}-comments`}
                >
                  {comments}
                </Pressable>
              )}
              <Text role="caption" tone="secondary" hidden={true}>
                {DOT}
              </Text>
              {age}
            </View>
          )}
        </>
      }
      testID={testID}
    />
  );
}
