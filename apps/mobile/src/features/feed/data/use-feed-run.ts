import { ApiError } from '@citizenrun/shared';
import type { ErrorCode, OfficeSummary } from '@citizenrun/shared';
import { useRunForOffice } from '@citizenrun/shared/api';
import { onlineManager } from '@tanstack/react-query';
import { useCallback } from 'react';

export type FeedRunResult = { ok: true } | { ok: false; code: ErrorCode };

/** Sends E-RUN-01 for the office; patches no cache of the feed and never navigates. */
export function useFeedRun(): { run: (office: OfficeSummary) => Promise<FeedRunResult> } {
  const { mutateAsync } = useRunForOffice({ mutation: { networkMode: 'always', retry: false } });
  const run = useCallback(
    async (office: OfficeSummary): Promise<FeedRunResult> => {
      if (!onlineManager.isOnline()) return { ok: false, code: 'internal' };
      try {
        // An empty body: the ballot line is chosen in the plan. The client always sends a JSON
        // content type, and the API reads no body under it as a malformed request.
        await mutateAsync({ id: office.id, data: {} });
        return { ok: true };
      } catch (caught) {
        return { ok: false, code: caught instanceof ApiError ? caught.code : 'internal' };
      }
    },
    [mutateAsync],
  );
  return { run };
}
