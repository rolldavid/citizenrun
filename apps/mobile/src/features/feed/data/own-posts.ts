import type { PostView } from '@citizenrun/shared';
import { deletePost, getGetPostQueryOptions } from '@citizenrun/shared/api';
import { useQueries } from '@tanstack/react-query';
import type { UseQueryResult } from '@tanstack/react-query';
import { useEffect, useState } from 'react';

import { postUpload, usePostUpload } from '@/features/post';
import { attempt, querySource, readApiFailure } from '@/lib/view-models/query';
import type { Outcome, QuerySource } from '@/lib/view-models/query';

export type OwnRecentPosts = {
  posts: readonly PostView[];
  sources: readonly QuerySource[];
  gone: readonly boolean[]; // by position in the recent ids: E-POST-02 answered not_found
};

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
 * The posts E-POST-01 created in this app session, newest first (E-POST-02 each). Read again when
 * Home mounts, when the app regains focus and on refresh, never by polling: a post the upload
 * wrote into the cache after Home mounted is shown as written. A post that is gone is forgotten;
 * one whose read failed is left out.
 */
export function useOwnRecentPosts(): {
  posts: readonly PostView[];
  sources: readonly QuerySource[];
} {
  const { recentPostIds } = usePostUpload();
  const [mountedAt] = useState(() => Date.now());
  const own = useQueries({
    queries: recentPostIds.map((id) =>
      getGetPostQueryOptions<PostView, Error>(id, {
        query: {
          refetchOnMount: (query) => query.state.dataUpdatedAt < mountedAt,
          refetchOnWindowFocus: true,
        },
      }),
    ),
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
