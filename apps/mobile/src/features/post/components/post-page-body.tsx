import { useCallback, useMemo, useRef } from 'react';
import type { JSX, ReactElement } from 'react';
import { View } from 'react-native';
import type { HostInstance, ViewStyle } from 'react-native';

import { PublicFooter } from '@/features/nudges';
import type { PostData, PostViewModel } from '@/features/post/view-models/post.types';
import { useScreenFocused } from '@/lib/navigation';
import { List } from '@/ui/components/list';
import { PostCard } from '@/ui/components/post-card';
import { Screen } from '@/ui/components/screen';
import { presentPostCard } from '@/ui/present/post-card';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { size, space } from '@/ui/tokens';
import { noSnippet } from '@/ui/web-attrs';

import {
  CommentListRow,
  CommentsHeading,
  PostComposer,
  SignInLine,
  TagRows,
} from './post-comments';
import { PostMediaBox } from './post-media';
import { PostOverlays, isOverlayOpen, usePostMenu } from './post-menus';
import type { MenuAnchor } from './post-menus';
import { PostShortcuts } from './post-shortcuts';
import { commentItems } from './present-comment';
import type { CommentItem } from './present-comment';
import { usePostT, usePresentContext } from './use-post-t';

type ReadyPost = Extract<PostViewModel, { status: 'ready' }>;

// As wide as the screen's column, and in the middle of a wider window with it.
const FOOT_COLUMN: ViewStyle = { width: '100%', maxWidth: size.feedColumn, alignSelf: 'center' };
// Where the card's three-dot button stands: the end of its header. A menu opens from here.
const MENU_ANCHOR: ViewStyle = {
  position: 'absolute',
  top: 0,
  right: space.feedGap,
  width: size.target,
  height: size.cardHeaderMin,
};
const TAGS: ViewStyle = { paddingTop: space.x2 };
const END_ROOM: ViewStyle = { height: space.x6 };
// The box of the post and its comments fills the screen under the bar: their list scrolls in it.
const CONTENT: ViewStyle = { flex: 1 };

function keyOf(item: CommentItem): string {
  return item.key;
}

function typeOf(item: CommentItem): string {
  return item.isReply ? 'reply' : 'comment';
}

/** The post's card. Its menu opens at `anchor`, a box where the card's three-dot button stands. */
function Card({
  data,
  active,
  heroKey,
  onOpenMenu,
  anchor,
}: {
  data: PostData;
  active: boolean;
  heroKey: string | null;
  onOpenMenu: (anchor: MenuAnchor) => void;
  anchor: MenuAnchor;
}): JSX.Element {
  const { t } = usePostT();
  const ctx = usePresentContext();
  return (
    <PostCard
      {...presentPostCard(data.entry, t, ctx, {
        media: <PostMediaBox data={data} active={active} heroKey={heroKey} />,
        onOpenMenu: () => {
          onOpenMenu(anchor);
        },
        place: 'page',
        testID: 'post.card',
      })}
    />
  );
}

/**
 * The post as a page, on a phone and in the medium shell: one list whose header is the post's
 * card, its tags and the heading of the comments, and whose rows are the comments with their
 * replies. The composer is the screen's footer. The list is as wide as the column, as the feed's
 * is, so the card stands in it as it does in the feed and nothing cuts it; everything under the
 * card keeps the gutter. All of it is the words and pictures of accounts, so one view holds it
 * that search engines are told not to quote (INV-19). For a visitor with no session on the web the
 * footer is the public footer, and the line that asks to sign in ends the comments, so one bar
 * stands at the bottom. The card's media box is where a photo that grows from a grid lands
 * (MO-grid-to-post).
 */
export function PostPageBody({
  vm,
  onBack,
  heroKey,
}: {
  vm: ReadyPost;
  onBack: () => void;
  /** The key the post shares with the grid cells that open it; null on no route of a post. */
  heroKey: string | null;
}): JSX.Element {
  const { data } = vm;
  const { t } = usePostT();
  const layout = useBreakpoint();
  const focused = useScreenFocused();
  const { menu, openPost, openComment, close } = usePostMenu();
  const cardMenu = useRef<HostInstance | null>(null);
  const active = focused && !isOverlayOpen(data, menu);
  // The public footer is the page's: a post drawn over the page it was opened from has none.
  const chrome = data.presentation === 'page' ? data.publicPage : null;

  const { gutter } = layout;
  const items = useMemo(() => commentItems(data.comments.items), [data.comments.items]);
  const renderItem = useCallback(
    (item: CommentItem): ReactElement => (
      <View style={{ paddingHorizontal: gutter }}>
        <CommentListRow item={item} data={data} onOpenMenu={openComment} />
      </View>
    ),
    [data, openComment, gutter],
  );

  const header = (
    <View>
      <View>
        <Card
          data={data}
          active={active}
          heroKey={heroKey}
          onOpenMenu={openPost}
          anchor={cardMenu}
        />
        <View ref={cardMenu} collapsable={false} pointerEvents="none" style={MENU_ANCHOR} />
      </View>
      {data.tags.length === 0 ? null : (
        <View style={[TAGS, { paddingHorizontal: gutter }]}>
          <TagRows tags={data.tags} />
        </View>
      )}
      <View style={{ paddingHorizontal: gutter }}>
        <CommentsHeading data={data} />
      </View>
    </View>
  );

  return (
    <>
      <Screen
        width="feed"
        scroll={false}
        appBar={{ variant: 'screen', title: t('post:title'), onBack }}
        offline={vm.stale}
        footer={
          chrome === null ? (
            <View style={FOOT_COLUMN}>
              <PostComposer data={data} />
            </View>
          ) : (
            <PublicFooter chrome={chrome} testID="public.footer" />
          )
        }
        testID="post.screen"
      >
        <View style={CONTENT} testID="post.content" {...noSnippet()}>
          <PostShortcuts
            onToggleLike={data.entry.onToggleLike}
            enabled={data.state === 'live' && !vm.stale && focused}
          />
          <List<CommentItem>
            items={items}
            renderItem={renderItem}
            keyOf={keyOf}
            typeOf={typeOf}
            header={header}
            separator="none"
            loadingShape="row"
            status={data.comments.status}
            end={
              chrome !== null && data.composer.mode === 'signedOut' ? (
                <View>
                  <SignInLine onPress={data.composer.onAskToComment} place="list" />
                  <View style={END_ROOM} />
                </View>
              ) : (
                <View style={END_ROOM} />
              )
            }
            onEndReached={data.comments.onEndReached}
            onRetryMore={data.comments.onRetryMore}
            onRefresh={data.onRefresh}
            refreshing={vm.refreshing}
            restoreKey={`/p/${data.entry.post.id}#comments`}
            testID="post.comments"
          />
        </View>
      </Screen>
      <PostOverlays data={data} menu={menu} onCloseMenu={close} shareAnchor={cardMenu} />
    </>
  );
}
