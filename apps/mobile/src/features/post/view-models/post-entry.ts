import type { PostView } from '@citizenrun/shared';

import { publicPageUrl } from '@/lib/navigation';
import type { ItemMenu, PostEntry } from '@/lib/view-models/common.types';
import { userHref } from '@/lib/view-models/user-href';
import { isSharedOut } from '@/lib/share-target';
import type { ShareRequest } from '@/platform/share';

/** The share menu's request for a post: its public page and the author's handle as a data name. */
export function postShareRequest(post: Pick<PostView, 'id' | 'author'>): ShareRequest {
  return { kind: 'link', url: publicPageUrl(`/p/${post.id}`), title: `@${post.author.handle}` };
}

/** A post as a list or the post page hands it over: its links, its controls and its menu. */
export function buildPostEntry(
  post: PostView,
  ctx: {
    onToggleLike: (p: PostView) => void;
    onOpenComments: (postId: string) => void;
    onShare: (p: PostView) => void;
    menu: ItemMenu;
  },
): PostEntry {
  return {
    post,
    href: `/p/${post.id}`,
    authorHref: userHref(post.author),
    onToggleLike: () => {
      ctx.onToggleLike(post);
    },
    onToggleRepost: null, // reposts are not offered yet
    onOpenComments: () => {
      ctx.onOpenComments(post.id);
    },
    onShare: isSharedOut(post)
      ? null
      : () => {
          ctx.onShare(post);
        },
    menu: ctx.menu,
    itemKey: `post:${post.id}`,
  };
}
