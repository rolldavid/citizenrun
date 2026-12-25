import { relativeAge } from '@citizenrun/shared';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { JSX, ReactElement, RefObject } from 'react';
import { View } from 'react-native';
import type { HostInstance, ViewStyle } from 'react-native';

import { PublicFooter } from '@/features/nudges';
import type { PostViewModel } from '@/features/post/view-models/post.types';
import { useScreenFocused } from '@/lib/navigation';
import { ActionRow } from '@/ui/components/action-row';
import { Avatar } from '@/ui/components/avatar';
import { linkTo, pageOf, restFocus } from '@/ui/components/focus-rest';
import { IconButton } from '@/ui/components/icon-button';
import { LinkifiedText } from '@/ui/components/linkified-text';
import { List } from '@/ui/components/list';
import { ListRow } from '@/ui/components/list-row';
import { MediaBoxContext } from '@/ui/components/media-tap-layer';
import { Screen } from '@/ui/components/screen';
import { presentPostActions } from '@/ui/present/post-card';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { space } from '@/ui/tokens';
import { noSnippet } from '@/ui/web-attrs';

import { CommentListRow, CommentsHeading, PostComposer, TagChips } from './post-comments';
import { PostMediaBox } from './post-media';
import { PostOverlays, isOverlayOpen, usePostMenu } from './post-menus';
import { PanesFrame } from './post-panes-frame';
import type { PanesFrameProps } from './post-panes-frame';
import { PostShortcuts } from './post-shortcuts';
import { commentItems } from './present-comment';
import type { CommentItem } from './present-comment';
import { usePostT, usePresentContext } from './use-post-t';

type ReadyPost = Extract<PostViewModel, { status: 'ready' }>;

/** A handle as it is written, and what stands between it and the age. */
const AT = '@';
const DOT = ' · ';

const LIST: ViewStyle = { flex: 1, minHeight: 0 };
const CAPTION: ViewStyle = { paddingBottom: space.x2 };
const PAGE: ViewStyle = { paddingTop: space.x4 };
const END_ROOM: ViewStyle = { height: space.x4 };

function keyOf(item: CommentItem): string {
  return item.key;
}

function typeOf(item: CommentItem): string {
  return item.isReply ? 'reply' : 'comment';
}

/**
 * The post in two panes, at expanded: its media at the left on the well, as tall as the window
 * allows, and at the right its author, caption, tags and comments, with the action row and the
 * composer at the pane's foot. The comments scroll inside the pane. Nothing is drawn over the
 * media but what the media draws itself, and a double tap on it likes the post. The media's box
 * is where a photo that grows from a grid lands (MO-grid-to-post).
 */
function Panes({
  vm,
  form,
  row,
  heroKey,
  settled = true,
}: {
  vm: ReadyPost;
  form: PanesFrameProps['form'];
  /** Reaches the row of the two panes, for a caller that reads where it stands. */
  row?: RefObject<HostInstance | null>;
  /** The key the post shares with the grid cells that open it; null on no route of a post. */
  heroKey: string | null;
  /** False while what holds the panes is still coming into place. */
  settled?: boolean;
}): JSX.Element {
  const { data } = vm;
  const { t } = usePostT();
  const ctx = usePresentContext();
  const layout = useBreakpoint();
  const focused = useScreenFocused();
  const { menu, openPost, openComment, close } = usePostMenu();
  const more = useRef<HostInstance | null>(null);
  const actionRow = useRef<HostInstance | null>(null);
  const active = focused && !isOverlayOpen(data, menu);
  // A question that is open as the panes arrive in a dialog, as when the window grew under it, comes
  // after the dialog: of two that open at once the one behind would keep the focus.
  const [drawn, setDrawn] = useState<HostInstance | null>(null);
  const isStanding = form === 'page' || drawn !== null;

  const { entry } = data;
  const { post } = entry;
  const { author } = post;
  const handle = AT + author.handle;
  const actions = presentPostActions(entry);
  const pad: ViewStyle = { paddingHorizontal: layout.gutter };
  // The row keeps a card's padding of its own, so it is given what the gutter has beyond it: its
  // first icon stands on the line the words start at, as it does in a card.
  const rowPad: ViewStyle = { paddingHorizontal: layout.gutter - space.cardPadding };

  const items = useMemo(() => commentItems(data.comments.items), [data.comments.items]);
  // The comments keep the gutter inside what scrolls, as they do on the post's page: the list
  // reaches the pane's edges, so a row's menu button and a focus ring at the gutter are drawn whole.
  const { gutter } = layout;
  const renderItem = useCallback(
    (item: CommentItem): ReactElement => (
      <View style={{ paddingHorizontal: gutter }}>
        <CommentListRow item={item} data={data} onOpenMenu={openComment} />
      </View>
    ),
    [data, openComment, gutter],
  );

  const header = (
    <View style={pad}>
      {post.caption === null || post.caption === '' ? null : (
        <View style={CAPTION}>
          <LinkifiedText text={post.caption} role="body" testID="post.caption" />
        </View>
      )}
      <TagChips tags={data.tags} />
      <CommentsHeading data={data} />
    </View>
  );

  return (
    <>
      {/* In the dialog this is the dialog's layer, so the key waits while a menu stands over it. */}
      <PostShortcuts
        onToggleLike={entry.onToggleLike}
        enabled={data.state === 'live' && !vm.stale && focused}
      />
      <PanesFrame
        form={form}
        {...(row === undefined ? {} : { row })}
        media={
          <MediaBoxContext
            value={{
              href: null,
              onDoubleTap: post.viewer.liked || actions === null ? null : entry.onToggleLike,
              onOpen: null,
              testID: null,
              pagers: 'inside',
            }}
          >
            <PostMediaBox data={data} active={active} heroKey={heroKey} settled={settled} />
          </MediaBoxContext>
        }
        side={
          <>
            <View style={pad}>
              <ListRow
                leading={
                  <Avatar
                    size="sm"
                    image={
                      author.avatar === null
                        ? null
                        : { key: author.avatar.key, url: author.avatar.url }
                    }
                    name={author.name}
                    handle={author.handle}
                    decorative={true}
                  />
                }
                title={author.name ?? handle}
                subtitle={
                  (author.name === null ? '' : handle + DOT) +
                  relativeAge(post.createdAt, ctx.now, ctx.locale, t)
                }
                href={entry.authorHref}
                trailing={{
                  kind: 'action',
                  node: (
                    <View ref={more} collapsable={false}>
                      <IconButton
                        icon="more"
                        variant="plain"
                        label={t('common:ui.more')}
                        onPress={() => {
                          openPost(more);
                        }}
                        testID="post.menu-button"
                      />
                    </View>
                  ),
                }}
                testID="post.author"
              />
            </View>
            <View ref={setDrawn} style={LIST} collapsable={false}>
              <List<CommentItem>
                items={items}
                renderItem={renderItem}
                keyOf={keyOf}
                typeOf={typeOf}
                header={header}
                separator="none"
                loadingShape="row"
                status={data.comments.status}
                end={<View style={END_ROOM} />}
                onEndReached={data.comments.onEndReached}
                onRetryMore={data.comments.onRetryMore}
                restoreKey={`/p/${post.id}#comments`}
                testID="post.comments"
              />
            </View>
            {actions === null ? null : (
              <View ref={actionRow} collapsable={false} style={rowPad}>
                <ActionRow {...actions} />
              </View>
            )}
            <PostComposer data={data} ground="surface" />
          </>
        }
      />
      {isStanding ? (
        <PostOverlays
          data={data}
          menu={menu}
          onCloseMenu={close}
          // The share menu opens by the row that holds Share, or by the three-dot button without one.
          shareAnchor={actions === null ? more : actionRow}
        />
      ) : null}
    </>
  );
}

/**
 * Gives the focus back when the dialog has gone. The dialog is a route over the page it was opened
 * from, and that page is out of the keyboard's reach while the dialog stands: what opened the
 * dialog lost the focus before the dialog's layer could note it, so the layer has nothing to hand
 * the focus back to. Once the dialog has left and the focus rests on nothing, it goes to the link
 * to the post on the page under it, which is what opened the dialog, or else to that page's
 * heading (DS-focus). A phone's view stands in no page: there nothing is done.
 */
function useFocusBack(row: RefObject<HostInstance | null>, href: string): void {
  const pending = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    // Drawn again before the focus was placed: the dialog never left.
    if (pending.current !== null) {
      clearTimeout(pending.current);
      pending.current = null;
    }
    const page = pageOf(row.current);
    if (page === null) {
      return undefined;
    }
    return () => {
      // After this change of the page is whole: the route is gone, the page under it is in reach
      // again, and the dialog's own layer has handed back what it noted.
      pending.current = setTimeout(() => {
        pending.current = null;
        restFocus(page, linkTo(page, href));
      }, 0);
    };
  }, [row, href]);
}

/**
 * The two panes of the post in the dialog over the page it was opened from. When the dialog has
 * gone, the focus goes back to what opened it. `settled` is false while the dialog is still coming
 * in: the media's box is where it will stay only after that.
 */
export function PostDialogPanes({
  vm,
  heroKey,
  settled,
}: {
  vm: ReadyPost;
  heroKey: string | null;
  settled: boolean;
}): JSX.Element {
  const row = useRef<HostInstance | null>(null);
  useFocusBack(row, vm.data.entry.href);
  return <Panes vm={vm} form="dialog" row={row} heroKey={heroKey} settled={settled} />;
}

/**
 * The post loaded by its own address at expanded: the same two panes as a page. The panes hold the
 * words and pictures of accounts, so the view round them is one search engines are told not to
 * quote (INV-19). A visitor with no session on the web finds the public footer under the page; the
 * line that asks to sign in stays at the foot of the pane.
 */
export function PostPanesPage({
  vm,
  onBack,
  heroKey,
}: {
  vm: ReadyPost;
  onBack: () => void;
  heroKey: string | null;
}): JSX.Element {
  const { t } = usePostT();
  const chrome = vm.data.publicPage;
  return (
    <Screen
      width="profile"
      scroll={false}
      appBar={{ variant: 'screen', title: t('post:title'), onBack }}
      offline={vm.stale}
      {...(chrome === null ? {} : { footer: <PublicFooter chrome={chrome} /> })}
      testID="post.screen"
    >
      <View style={PAGE} testID="post.content" {...noSnippet()}>
        <Panes vm={vm} form="page" heroKey={heroKey} />
      </View>
    </Screen>
  );
}
