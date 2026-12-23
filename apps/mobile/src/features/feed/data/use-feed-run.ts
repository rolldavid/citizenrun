import { ApiError } from '@citizenrun/shared';
import type { ErrorCode, OfficeSummary } from '@citizenrun/shared';
import { getRunForOfficeMutationKey, runForOffice } from '@citizenrun/shared/api';
import { onlineManager, useMutation } from '@tanstack/react-query';
import { useCallback } from 'react';

import { requestNudge } from '@/features/nudges';

export type FeedRunResult = { ok: true } | { ok: false; code: ErrorCode };

/** The office a Run press names: its id for the request, its slug for the nudge's path. */
type RunVars = { id: string; slug: string };

/** Sends E-RUN-01 for the office; patches no cache of the feed and never navigates. */
export function useFeedRun(): { run: (office: OfficeSummary) => Promise<FeedRunResult> } {
  const { mutateAsync } = useMutation<Awaited<ReturnType<typeof runForOffice>>, unknown, RunVars>({
    mutationKey: getRunForOfficeMutationKey(),
    // An empty body: the ballot line is chosen in the plan. The client always sends a JSON
    // content type, and the API reads no body under it as a malformed request.
    mutationFn: ({ id }) => runForOffice(id, {}),
    networkMode: 'always',
    retry: false,
    // The mutation's own option: it runs on a 201 or the 200 of the open declaration, before the
    // caller opens the plan, and still runs when the card that pressed has unmounted.
    onSuccess: (_detail, { slug }) => {
      requestNudge('after_run', `/office/${slug}/run`);
    },
  });
  const run = useCallback(
    async (office: OfficeSummary): Promise<FeedRunResult> => {
      if (!onlineManager.isOnline()) return { ok: false, code: 'internal' };
      try {
        await mutateAsync({ id: office.id, slug: office.slug });
        return { ok: true };
      } catch (caught) {
        return { ok: false, code: caught instanceof ApiError ? caught.code : 'internal' };
      }
    },
    [mutateAsync],
  );
  return { run };
}
