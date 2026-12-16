import { useCallback, useMemo, useRef } from 'react';
import type { JSX, ReactElement } from 'react';
import { View } from 'react-native';
import type { HostInstance, ViewStyle } from 'react-native';

import type { PostData, PostViewModel } from '@/features/post/view-models/post.types';
import { useScreenFocused } from '@/lib/navigation';
import { List } from '@/ui/components/list';
import { PostCard } from '@/ui/components/post-card';
import { Screen } from '@/ui/components/screen';
import { presentPostCard } from '@/ui/present/post-card';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { size, space } from '@/ui/tokens';

import { CommentListRow, CommentsHeading, PostComposer, TagRows } from './post-comments';
import { PostMedia } from './post-media';
import { PostOverlays, isOverlayOpen, usePostMenu } from './post-menus';
import type { MenuAnchor } from './post-menus';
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
  onOpenMenu,
  anchor,
}: {
  data: PostData;
  active: boolean;
  onOpenMenu: (anchor: MenuAnchor) => void;
  anchor: MenuAnchor;
}): JSX.Element {
  const { t } = usePostT();
  const ctx = usePresentContext();
  return (
    <PostCard
      {...presentPostCard(data.entry, t, ctx, {
        media: <PostMedia data={data} active={active} />,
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
 * card keeps the gutter.
 */
export function PostPageBody({ vm, onBack }: { vm: ReadyPost; onBack: () => void }): JSX.Element {
  const { data } = vm;
  const { t } = usePostT();
  const layout = useBreakpoint();
  const focused = useScreenFocused();
  const { menu, openPost, openComment, close } = usePostMenu();
  const cardMenu = useRef<HostInstance | null>(null);
  const active = focused && !isOverlayOpen(data, menu);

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
        <Card data={data} active={active} onOpenMenu={openPost} anchor={cardMenu} />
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
          <View style={FOOT_COLUMN}>
            <PostComposer data={data} />
          </View>
        }
        testID="post.screen"
      >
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
          onRefresh={data.onRefresh}
          refreshing={vm.refreshing}
          restoreKey={`/p/${data.entry.post.id}#comments`}
          testID="post.comments"
        />
      </Screen>
      <PostOverlays data={data} menu={menu} onCloseMenu={close} shareAnchor={cardMenu} />
    </>
  );
}
