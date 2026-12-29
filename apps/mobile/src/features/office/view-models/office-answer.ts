import { officeFilingStanding } from '@citizenrun/shared';
import type { OfficeDetail } from '@citizenrun/shared';

import type { FeedOriginEvent } from '@/lib/navigation';
import type { OfficeActions } from '@/lib/view-models/common.types';

// What the office's hook reads of the answer itself. The rest of the page's data is built with the
// page, which loads on demand (office.build.ts), so no first load carries it.

/** The feed event an office action reports when the page was opened from a feed item; null when it reports none. */
export function officeActionEvent(
  action: 'follow' | 'bookmark' | 'run',
  actions: Pick<OfficeActions, 'following' | 'bookmarked' | 'runState'>,
): FeedOriginEvent | null {
  switch (action) {
    case 'follow':
      // An unfollow reports nothing.
      return actions.following ? null : 'follow';
    case 'bookmark':
      return actions.bookmarked ? null : 'bookmark';
    case 'run':
      // Pressing a running Run opens the plan and reports nothing.
      return actions.runState === 'idle' ? 'run' : null;
    default:
      return null;
  }
}

/** The office as it stands at `now`: an answer kept past the closing minute reads as closed. */
export function officeAt(office: OfficeDetail, now: Date): OfficeDetail {
  return office.filingStatus !== 'closed' && officeFilingStanding(office, now).state === 'closed'
    ? { ...office, filingStatus: 'closed' }
    : office;
}
