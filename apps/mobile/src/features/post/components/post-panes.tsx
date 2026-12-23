import { relativeAge } from '@citizenrun/shared';
import { useCallback, useEffect, useMemo, useRef } from 'react';
import type { JSX, ReactElement, RefObject } from 'react';
import { View } from 'react-native';
import type { HostInstance, ViewStyle } from 'react-native';

import { PublicFooter } from '@/features/nudges';
import type { PostViewModel } from '@/features/post/view-models/post.types';
import { useScreenFocused } from '@/lib/navigation';
import { ActionRow } from '@/ui/components/action-row';
import { Avatar } from '@/ui/components/avatar';
import { Dialog } from '@/ui/components/dialog';
import { linkTo, pageOf, restFocus } from '@/ui/components/focus-rest';
import { IconButton } from '@/ui/components/icon-button';
import { LinkifiedText } from '@/ui/components/linkified-text';
import { List } from '@/ui/components/list';
import { ListRow } from '@/ui/components/list-row';
import { MediaBoxContext } from '@/ui/components/media-tap-layer';
import { Screen } from '@/ui/components/screen';
import { presentPostActions } from '@/ui/present/post-card';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useTheme } from '@/ui/theme';
import { rule, size, space } from '@/ui/tokens';
import { noSnippet } from '@/ui/web-attrs';

import { CommentListRow, CommentsHeading, PostComposer, TagRows } from './post-comments';
import { PostMedia } from './post-media';
import { PostOverlays, isDialogOpen, isOverlayOpen, usePostMenu } from './post-menus';
import { PostShortcuts } from './post-shortcuts';
import { commentItems } from './present-comment';
import type { CommentItem } from './present-comment';
import { useGuardedClose } from './use-guarded-close';
import { usePostT, usePresentContext } from './use-post-t';

type ReadyPost = Extract<PostViewModel, { status: 'ready' }>;

/** A handle as it is written, and what stands between it and the age. */
const AT = '@';
const DOT = ' · ';

const ROW: ViewStyle = { flexDirection: 'row' };
const MEDIA_PANE: ViewStyle = {
  flex: 1,
  minWidth: 0,
  alignItems: 'center',
  justifyContent: 'center',
};
const MEDIA_BOX: ViewStyle = { width: '100%' };
const SIDE: ViewStyle = { width: size.messagesList };
// The pane is as tall as the media beside it: what it holds never makes the row taller.
const SIDE_FILL: ViewStyle = { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 };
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
 * media but what the media draws itself, and a double tap on it likes the post.
 */
function Panes({
  vm,
  row,
}: {
  vm: ReadyPost;
  /** Reaches the row of the two panes, for a caller that reads where it stands. */
  row?: RefObject<HostInstance | null>;
}): JSX.Element {
  const { data } = vm;
  const { t } = usePostT();
  const ctx = usePresentContext();
  const theme = useTheme();
  const layout = useBreakpoint();
  const focused = useScreenFocused();
  const { menu, openPost, openComment, close } = usePostMenu();
  const more = useRef<HostInstance | null>(null);
  const actionRow = useRef<HostInstance | null>(null);
  const active = focused && !isOverlayOpen(data, menu);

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
  const renderItem = useCallback(
    (item: CommentItem): ReactElement => (
      <CommentListRow item={item} data={data} onOpenMenu={openComment} />
    ),
    [data, openComment],
  );

  const header = (
    <View>
      {post.caption === null || post.caption === '' ? null : (
        <View style={CAPTION}>
          <LinkifiedText text={post.caption} role="body" testID="post.caption" />
        </View>
      )}
      <TagRows tags={data.tags} />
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
      <View ref={row} style={ROW}>
        <View style={[MEDIA_PANE, { backgroundColor: theme.color.well }]}>
          {/* Never wider than a canvas of the feed, so its height stays inside the window. */}
          <View style={[MEDIA_BOX, { maxWidth: layout.canvasWidth }]}>
            <MediaBoxContext
              value={{
                href: null,
                onDoubleTap: post.viewer.liked || actions === null ? null : entry.onToggleLike,
                onOpen: null,
                testID: null,
              }}
            >
              <PostMedia data={data} active={active} />
            </MediaBoxContext>
          </View>
        </View>
        <View style={{ width: rule.hairline, backgroundColor: theme.color.rule }} />
        <View style={SIDE}>
          <View style={SIDE_FILL}>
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
            <View style={[LIST, pad]}>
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
            <PostComposer data={data} />
          </View>
        </View>
      </View>
      <PostOverlays
        data={data}
        menu={menu}
        onCloseMenu={close}
        // The share menu opens by the row that holds Share, or by the three-dot button without one.
        shareAnchor={actions === null ? more : actionRow}
      />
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
 * The post over the page it was opened from: the two panes in a large dialog named by the
 * screen's title. Closing it goes back, and the focus goes back to what opened it. While a
 * question stands over it, the dialog stays.
 */
export function PostDialog({ vm }: { vm: ReadyPost }): JSX.Element {
  const { t } = usePostT();
  const onClose = useGuardedClose(isDialogOpen(vm.data), vm.data.onClose);
  const row = useRef<HostInstance | null>(null);
  useFocusBack(row, vm.data.entry.href);
  return (
    <Dialog open={true} size="lg" title={t('post:title')} onClose={onClose} testID="post.dialog">
      <Panes vm={vm} row={row} />
    </Dialog>
  );
}

/**
 * The post loaded by its own address at expanded: the same two panes as a page. The panes hold the
 * words and pictures of accounts, so the view round them is one search engines are told not to
 * quote (INV-19). A visitor with no session on the web finds the public footer under the page; the
 * line that asks to sign in stays at the foot of the pane.
 */
export function PostPanesPage({ vm, onBack }: { vm: ReadyPost; onBack: () => void }): JSX.Element {
  const { t } = usePostT();
  const chrome = vm.data.publicPage;
  return (
    <Screen
      width="profile"
      scroll={false}
      appBar={{ variant: 'screen', title: t('post:title'), onBack }}
      offline={vm.stale}
      {...(chrome === null
        ? {}
        : { footer: <PublicFooter chrome={chrome} testID="public.footer" /> })}
      testID="post.screen"
    >
      <View style={PAGE} testID="post.content" {...noSnippet()}>
        <Panes vm={vm} />
      </View>
    </Screen>
  );
}
