import { ApiError } from '@citizenrun/shared';
import type { ErrorCode, FeedItem, PostView } from '@citizenrun/shared';
import { useDeletePost, useRemoveMyTag } from '@citizenrun/shared/api';
import { onlineManager, useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';

import { commitFeedEdit, feedQueryKey, updateFeedItems } from '@/lib/optimistic-feed';

import { removeFeedItemsByKey } from './feed-pages';

export type PostActionResult = { ok: true } | { ok: false; code: ErrorCode };

function refusal(caught: unknown): PostActionResult {
  return { ok: false, code: caught instanceof ApiError ? caught.code : 'internal' };
}

/** The post without the viewer's user tag; the same object when it is another post or holds no such tag. */
function withoutViewerTag(post: PostView, postId: string, viewerId: string): PostView {
  if (post.id !== postId) return post;
  const tags = post.tags.filter((tag) => !(tag.targetType === 'user' && tag.id === viewerId));
  return tags.length === post.tags.length ? post : { ...post, tags };
}

/** The item with the viewer's tag removed from the post it shows; the same object when nothing changed. */
function dropViewerTag(item: FeedItem, postId: string, viewerId: string): FeedItem {
  switch (item.type) {
    case 'post':
    case 'office_share':
    case 'share': {
      const post = withoutViewerTag(item.post, postId, viewerId);
      return post === item.post ? item : { ...item, post };
    }
    case 'repost': {
      const original = withoutViewerTag(item.original, postId, viewerId);
      return original === item.original ? item : { ...item, original };
    }
    case 'run_against':
    case 'sleeper_win':
    case 'results':
    case 'deadline':
    case 'new_filing':
    case 'issue_spotlight':
    case 'paid_offices':
    case 'nationwide_story':
    case 'suggested_follows':
    case 'set_location':
    case 'confirm_districts':
    default:
      return item;
  }
}

/** E-POST-03 from the feed. Not optimistic: the item leaves the cached feed after the server answers. */
export function useDeleteFeedPost(): {
  send: (postId: string, itemKey: string | null) => Promise<PostActionResult>;
} {
  const client = useQueryClient();
  const { mutateAsync } = useDeletePost({ mutation: { networkMode: 'always', retry: false } });
  const send = useCallback(
    async (postId: string, itemKey: string | null): Promise<PostActionResult> => {
      if (!onlineManager.isOnline()) return { ok: false, code: 'internal' };
      const cache = client.getQueryCache();
      const query = cache.find({ queryKey: feedQueryKey() });
      try {
        await mutateAsync({ id: postId });
      } catch (caught) {
        return refusal(caught);
      }
      if (itemKey !== null && query && cache.get(query.queryHash) === query) {
        commitFeedEdit(query, `delete:${itemKey}`, (data) => removeFeedItemsByKey(data, itemKey));
      }
      return { ok: true };
    },
    [client, mutateAsync],
  );
  return { send };
}

/** E-POST-06 from the feed. Not optimistic: the tag leaves the cached feed after the server answers. */
export function useRemoveFeedTag(): {
  send: (postId: string, viewerId: string) => Promise<PostActionResult>;
} {
  const client = useQueryClient();
  const { mutateAsync } = useRemoveMyTag({ mutation: { networkMode: 'always', retry: false } });
  const send = useCallback(
    async (postId: string, viewerId: string): Promise<PostActionResult> => {
      if (!onlineManager.isOnline()) return { ok: false, code: 'internal' };
      const cache = client.getQueryCache();
      const queries = cache.findAll({ queryKey: feedQueryKey() });
      try {
        await mutateAsync({ id: postId });
      } catch (caught) {
        return refusal(caught);
      }
      const dropTag = (item: FeedItem): FeedItem => dropViewerTag(item, postId, viewerId);
      for (const query of queries) {
        if (cache.get(query.queryHash) === query) {
          commitFeedEdit(query, `tag:${postId}`, (data) => updateFeedItems(data, dropTag));
        }
      }
      return { ok: true };
    },
    [client, mutateAsync],
  );
  return { send };
}
