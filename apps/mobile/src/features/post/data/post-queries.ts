import type { CommentView, CommentViewPage, PostView } from '@citizenrun/shared';
import {
  getListRepliesQueryOptions,
  useGetPost,
  useListCommentsInfinite,
} from '@citizenrun/shared/api';
import type { getPost } from '@citizenrun/shared/api';
import { useQueries } from '@tanstack/react-query';
import type { InfiniteData } from '@tanstack/react-query';
import { useCallback, useMemo } from 'react';

import { querySource, readApiFailure } from '@/lib/view-models/query';
import type { QuerySource } from '@/lib/view-models/query';

import type { PostPage } from './use-post-page-answer';

/** One page of comments or replies (E-CMT-01, E-CMT-04). */
export const COMMENT_PAGE_LIMIT = 20;

export type PostQuery = {
  post: PostView | null;
  source: QuerySource;
  notFound: boolean; // E-POST-02 answered not_found: the post is gone or not the viewer's to see
  refetch: () => void;
};

/** E-POST-02's answer as the generated client types it. */
type PostAnswer = Awaited<ReturnType<typeof getPost>>;

/**
 * The post (E-POST-02). Read again when a screen mounts and when the app regains focus (the client's
 * defaults), which is how an author's processing post becomes live: nothing polls. `page` is the
 * page's own data (E-WEB-18), the query's initial data as of the page's load time: it is not asked
 * again on mount, and focus still reads it again.
 */
export function usePostQuery(id: string, page: PostPage | null = null): PostQuery {
  // Typed as the shared PostView, the response's schema; the page's data is the same body
  // E-POST-02 sends.
  const query = useGetPost<PostView, Error>(id, {
    query:
      page === null
        ? { refetchOnWindowFocus: true }
        : {
            refetchOnWindowFocus: true,
            initialData: page.answer.data as unknown as PostAnswer,
            initialDataUpdatedAt: page.takenAt,
            // Data updated at the load time is stale at once: without this the query asks again on mount.
            refetchOnMount: false,
          },
  });
  const { refetch } = query;
  const refetchPost = useCallback(() => {
    void refetch();
  }, [refetch]);
  const failure = query.error === null ? null : readApiFailure(query.error);
  return {
    post: query.data ?? null,
    source: querySource(query),
    notFound: failure?.kind === 'api' && failure.code === 'not_found',
    refetch: refetchPost,
  };
}

export type CommentPages = {
  comments: readonly CommentView[] | null; // null before the first page; a repeated id keeps its first place
  source: QuerySource;
  isFetchingNextPage: boolean;
  nextPageFailed: boolean;
  hasNextPage: boolean;
  fetchNext: () => void; // only when hasNextPage && !isFetching
  retryNext: () => void;
  refetch: () => void;
};

/** The post's top-level comments, oldest first, each with up to two reply previews (E-CMT-01). */
export function useCommentPages(postId: string): CommentPages {
  const query = useListCommentsInfinite<InfiniteData<CommentViewPage, string | undefined>, Error>(
    postId,
    { limit: COMMENT_PAGE_LIMIT },
    {
      query: {
        initialPageParam: undefined,
        // undefined, never null, at the end: TanStack reads only undefined as "no next page".
        getNextPageParam: (last) => last.nextCursor ?? undefined,
      },
    },
  );
  const {
    data,
    hasNextPage,
    isFetching,
    isFetchingNextPage,
    isFetchNextPageError,
    fetchNextPage,
    refetch,
  } = query;
  const comments = useMemo(() => {
    if (data === undefined) return null;
    const seen = new Set<string>();
    const items: CommentView[] = [];
    for (const comment of data.pages.flatMap((page) => page.items)) {
      if (seen.has(comment.id)) continue;
      seen.add(comment.id);
      items.push(comment);
    }
    return items;
  }, [data]);
  const fetchNext = useCallback(() => {
    if (hasNextPage && !isFetching) void fetchNextPage();
  }, [hasNextPage, isFetching, fetchNextPage]);
  const retryNext = useCallback(() => {
    void fetchNextPage();
  }, [fetchNextPage]);
  const refetchAll = useCallback(() => {
    void refetch();
  }, [refetch]);
  return {
    comments,
    source: querySource(query),
    isFetchingNextPage,
    nextPageFailed: isFetchNextPageError,
    hasNextPage,
    fetchNext,
    retryNext,
    refetch: refetchAll,
  };
}

/** The reply pages asked for one comment: null for the first page, then each page's cursor. */
export type ReplyRequest = { commentId: string; cursors: readonly (string | null)[] };

export type ReplyPages = {
  replies: readonly CommentView[]; // the pages loaded so far, in order
  loading: boolean; // a page asked for has not answered yet
  nextCursor: string | null; // the last loaded page's cursor; null at the end or before any page
};

/**
 * More replies of top-level comments (E-CMT-04), 20 a page. A post shows any number of comments,
 * so the pages of every comment whose replies were asked for are read through one useQueries.
 */
export function useReplyPages(requests: readonly ReplyRequest[]): ReadonlyMap<string, ReplyPages> {
  const pages = requests.flatMap((request) =>
    request.cursors.map((cursor) => ({ commentId: request.commentId, cursor })),
  );
  const results = useQueries({
    queries: pages.map(({ commentId, cursor }) =>
      getListRepliesQueryOptions<CommentViewPage, Error>(
        commentId,
        cursor === null ? { limit: COMMENT_PAGE_LIMIT } : { limit: COMMENT_PAGE_LIMIT, cursor },
      ),
    ),
  });
  const byComment = new Map<string, ReplyPages>();
  pages.forEach(({ commentId }, index) => {
    const result = results[index];
    const entry = byComment.get(commentId) ?? { replies: [], loading: false, nextCursor: null };
    const page = result?.data;
    byComment.set(
      commentId,
      page === undefined
        ? { ...entry, loading: entry.loading || result?.status === 'pending', nextCursor: null }
        : {
            replies: [...entry.replies, ...page.items],
            loading: entry.loading,
            nextCursor: page.nextCursor,
          },
    );
  });
  return byComment;
}
