import type { PostView } from '@citizenrun/shared';
import {
  deletePost,
  getGetPostQueryKey,
  getGetPostQueryOptions,
  getPost,
} from '@citizenrun/shared/api';
import { useQueries } from '@tanstack/react-query';
import type { UseQueryResult } from '@tanstack/react-query';
import { useEffect, useState } from 'react';

import { postUpload, usePostUpload } from '@/features/post';
import { attempt, querySource, readApiFailure } from '@/lib/view-models/query';
import type { Outcome, QuerySource } from '@/lib/view-models/query';

import { loadFirstPicture } from './load-pictures';

export type OwnRecentPosts = {
  posts: readonly PostView[];
  sources: readonly QuerySource[];
  gone: readonly boolean[]; // by position in the recent ids: E-POST-02 answered not_found
};

/**
 * How long a post that is still `processing` rests before it is read again, by the reads so far:
 * most are done within two seconds, and a long video is asked after less and less.
 */
const READ_AGAIN_MS = [250, 250, 400, 400, 600, 800, 1000] as const;
const THEN_MS = 1500;
const LONG_AFTER_READS = 40;
const LONG_MS = 5000;

function readAgainAfter(reads: number): number {
  if (reads > LONG_AFTER_READS) return LONG_MS;
  return READ_AGAIN_MS[reads - 1] ?? THEN_MS;
}

/** E-POST-02 of one new post, read until the server has finished it. */
function ownPostQuery(id: string, mountedAt: number) {
  const queryKey = getGetPostQueryKey(id);
  return getGetPostQueryOptions<PostView, Error>(id, {
    query: {
      queryFn: async ({ client, signal }) => {
        const before = client.getQueryData<PostView>(queryKey);
        const post = await getPost(id, { signal });
        // It enters the feed with its picture there.
        if (before?.status === 'processing' && post.status === 'live') {
          await loadFirstPicture(post);
        }
        return post;
      },
      refetchOnMount: (query) => query.state.dataUpdatedAt < mountedAt,
      refetchOnWindowFocus: true,
      refetchInterval: ({ state }) =>
        state.data?.status === 'processing'
          ? readAgainAfter(state.dataUpdateCount + state.errorUpdateCount)
          : false,
    },
  });
}

function isNotFound(error: unknown): boolean {
  if (error === null) return false;
  const failure = readApiFailure(error);
  return failure.kind === 'api' && failure.code === 'not_found';
}

/** Built again only when a query's result changed, so the list keeps its identity between renders. */
function combine(results: UseQueryResult<PostView>[]): OwnRecentPosts {
  const gone = results.map((result) => isNotFound(result.error));
  return {
    posts: results.flatMap((result, index) =>
      gone[index] === true || result.data === undefined ? [] : [result.data],
    ),
    sources: results.map((result) => querySource(result)),
    gone,
  };
}

/**
 * The posts E-POST-01 created in this app session, newest first (E-POST-02 each). A post that the
 * server has not finished is read again until it has. The others are read when Home mounts, when
 * the app regains focus and on refresh: a post the upload wrote into the cache after Home mounted
 * is shown as written. A post that is gone is forgotten; one whose read failed is left out.
 */
export function useOwnRecentPosts(): {
  posts: readonly PostView[];
  sources: readonly QuerySource[];
} {
  const { recentPostIds } = usePostUpload();
  const [mountedAt] = useState(() => Date.now());
  const own = useQueries({
    queries: recentPostIds.map((id) => ownPostQuery(id, mountedAt)),
    combine,
  });

  const goneKey = recentPostIds.filter((_, index) => own.gone[index] === true).join(',');
  useEffect(() => {
    if (goneKey === '') return;
    for (const id of goneKey.split(',')) postUpload.forgetPost(id);
  }, [goneKey]);

  return own;
}

/** Deletes one of the viewer's own posts (E-POST-03). */
export async function deleteOwnPost(postId: string): Promise<Outcome<void>> {
  const outcome = await attempt(() => deletePost(postId));
  return outcome.ok ? { ok: true, value: undefined } : outcome;
}
