// The first page of Explore of a person with a session, for the page the server writes for them (E-WEB-05):
// the answer `GET /v1/explore` gives them to the question the app asks first, read by the same service and
// counted against the same limits. It is nobody else's: it is never kept, and its page is not stored.
import type { Issue } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { errorClassOf } from '../../lib/process-errors.ts';
import { spendDailyReads } from '../../middleware/daily-reads.ts';
import type { Reader } from '../../middleware/daily-reads.ts';
import { checkRateLimitPolicy } from '../../middleware/rate-limit.ts';
import type { Viewer } from '../../middleware/session.ts';
import { EXPLORE_LIMIT_DEFAULT, exploreGrid } from '../../services/explore/explore-grid.ts';
import { listIssues } from '../../services/reference/list-issues.ts';
import type { ExploreFirstPage } from './explore-first.ts';

/** How long the page waits for the list; then it goes out as the frame alone, and the app asks. */
export const EXPLORE_OWN_WAIT_MS = 400;

export type ExploreOwn = { page: ExploreFirstPage; issues: readonly Issue[] };

/** The list and the topics, or null where a limit is reached or everybody's offices stand in. */
async function read(
  deps: Deps,
  viewerId: string,
  reader: Reader,
  now: Date,
): Promise<ExploreOwn | null> {
  const allowed = await checkRateLimitPolicy(deps, { policy: 'explore_list', ...reader, now });
  if (!allowed.ok) {
    return null;
  }
  const spent = await spendDailyReads(deps, reader, 'list', 1, now);
  if (!spent.ok) {
    return null;
  }
  let units = 1;
  try {
    const [page, issues] = await Promise.all([
      exploreGrid(deps, {
        viewerId,
        home: null,
        issue: null,
        allIssues: true,
        scope: null,
        state: null,
        cursor: null,
        limit: EXPLORE_LIMIT_DEFAULT,
        now,
      }),
      listIssues(deps.db),
    ]);
    if (page.standIn === true) {
      return null;
    }
    units = Math.max(units, page.items.length);
    return {
      page: { ...page, items: page.items.filter((item) => item.kind !== 'post') },
      issues,
    };
  } finally {
    spent.finish(units - 1);
  }
}

/**
 * The person's own first page, or null: for an account that the app shows something else than Explore, for
 * a read that failed, and for one that takes longer than the page waits. The last goes on by itself, so the
 * app's own question finds its data in memory.
 */
export async function exploreOwn(
  deps: Deps,
  viewer: Viewer,
  reader: Reader,
  now: Date,
  waitMs: number = EXPLORE_OWN_WAIT_MS,
): Promise<ExploreOwn | null> {
  if (viewer.status !== 'active' || viewer.onboardingStep !== 'done') {
    return null;
  }
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(resolve, waitMs, null);
  });
  const reading = read(deps, viewer.userId, reader, now).catch((error: unknown) => {
    deps.logger.warn('web.explore_own_failed', { errorClass: errorClassOf(error) });
    return null;
  });
  try {
    return await Promise.race([reading, late]);
  } finally {
    clearTimeout(timer);
  }
}
