import type { Me } from '@citizenrun/shared';
import { useGetMe } from '@citizenrun/shared/api';

import { useSessionPresence } from '@/lib/session-state';

const NO_ISSUES: readonly string[] = [];

/**
 * The viewer's issue ids, in their own order, from the one Me query the app's root keeps (E-ME-01).
 * This reads that cache entry and never asks for it; [] with no session or before Me has answered.
 */
export function useViewerIssueIds(): readonly string[] {
  const presence = useSessionPresence();
  const { data } = useGetMe<Me, Error>({ query: { enabled: false } });
  if (presence === 'absent' || data === undefined) {
    return NO_ISSUES;
  }
  return data.issues.length === 0 ? NO_ISSUES : data.issues.map((issue) => issue.issueId);
}
