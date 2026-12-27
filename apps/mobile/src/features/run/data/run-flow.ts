import {
  getGetDeclarationQueryKey,
  getGetMeQueryKey,
  getGetOfficeQueryKey,
  getListMyDeclarationsInfiniteQueryKey,
  getListMyDeclarationsQueryKey,
  runForOffice,
} from '@citizenrun/shared/api';
import { onlineManager } from '@tanstack/react-query';
import type { QueryClient } from '@tanstack/react-query';

import { requestNudge } from '@/features/nudges';
import { patchOfficeViewerEverywhere } from '@/features/office';
import { navigateTo } from '@/lib/navigation';
import { applyFeedPatch } from '@/lib/optimistic-feed';
import { reportActionFailure } from '@/lib/optimistic-failures';
import { endRun, runMoment, stepRun } from '@/lib/run-request';
import type { RunAsk, RunStep } from '@/lib/run-request';
import { getSessionPresence } from '@/lib/session-state';
import { attempt, failureCode } from '@/lib/view-models/query';

// What happens between a yes and the plan. The one place in the app that sends E-RUN-01.

/** Codes after which the office is read again, so its Run slot shows why. */
const REFRESHING_CODES: ReadonlySet<string> = new Set([
  'office_retired',
  'office_not_runnable',
  'not_found',
]);
/** Codes the app's fixed paths already handle: the question goes without a word. */
const SILENT_CODES: ReadonlySet<string> = new Set(['unauthenticated', 'upgrade_required']);
/** Codes the same press cannot get past, now or in a minute. */
const FINAL_CODES: ReadonlySet<string> = new Set([
  ...REFRESHING_CODES,
  'account_suspended',
  'daily_limit_reached',
  'forbidden',
  'onboarding_incomplete',
]);

type FailureReason = Extract<RunStep, { at: 'failed' }>['reason'];

/** True where pressing again can still start the run. */
export function canTryAgain(reason: FailureReason): boolean {
  return !FINAL_CODES.has(reason);
}

function planHref(ask: RunAsk): string {
  return `/office/${ask.office.slug}/run`;
}

/**
 * The yes. Not optimistic: nothing reads Running before the server has answered. Two quick presses
 * send one request, because the first one moves the ask on at once.
 */
export async function confirmRun(ask: RunAsk, client: QueryClient): Promise<void> {
  const now = runMoment();
  if (now?.ask !== ask || (now.step.at !== 'asking' && now.step.at !== 'failed')) {
    return;
  }
  if (!onlineManager.isOnline()) {
    stepRun(ask, { at: 'failed', reason: 'offline' });
    return;
  }
  stepRun(ask, { at: 'sending' });
  const { office } = ask;
  const cache = client.getQueryCache();
  // The record of who is here: another one after the answer is another person.
  const person = cache.find({ queryKey: getGetMeQueryKey() });
  // An empty body: the ballot line is chosen in the plan. The client always sends a JSON content
  // type, and the API reads no body under it as a malformed request.
  const sent = await attempt(() => runForOffice(office.id, {}));
  if (
    getSessionPresence() !== 'present' ||
    (person !== undefined && cache.find({ queryKey: getGetMeQueryKey() }) !== person)
  ) {
    endRun(ask);
    return;
  }

  if (!sent.ok) {
    const code = failureCode(sent.failure);
    if (REFRESHING_CODES.has(code)) {
      void client.invalidateQueries({ queryKey: getGetOfficeQueryKey(office.slug) });
    }
    if (SILENT_CODES.has(code)) {
      endRun(ask);
      return;
    }
    const reason = onlineManager.isOnline() ? code : 'offline';
    // The page of the question was left while it waited: a toast says it where the person is now.
    if (!stepRun(ask, { at: 'failed', reason })) {
      reportActionFailure(code);
    }
    return;
  }

  // A 201, or the 200 of the declaration that was open already.
  const { declaration } = sent.value;
  client.setQueryData(getGetDeclarationQueryKey(declaration.id), sent.value);
  patchOfficeViewerEverywhere(client, office.id, { running: true, declarationId: declaration.id });
  applyFeedPatch(client, { entity: 'office', id: office.id, running: true });
  void client.invalidateQueries({ queryKey: getListMyDeclarationsQueryKey() });
  void client.invalidateQueries({ queryKey: getListMyDeclarationsInfiniteQueryKey() });
  ask.onRan?.();
  if (!stepRun(ask, { at: 'celebrating' })) {
    requestNudge('after_run', planHref(ask));
  }
}

/** Not now: nothing was sent. While the server is being asked the question cannot be left this way. */
export function declineRun(ask: RunAsk): void {
  if (runMoment()?.step.at !== 'sending') {
    endRun(ask);
  }
}

/** The celebration is over, by its time or by a press: the plan opens, or shows where it stands. */
export function endCelebration(ask: RunAsk): void {
  if (!endRun(ask)) {
    return;
  }
  // Asked only now, before the plan can first render, so it never stands over the celebration.
  requestNudge('after_run', planHref(ask));
  if (ask.openPlan) {
    navigateTo(planHref(ask));
  }
}

/** The page it was asked on is gone, or the person is: what stands of it goes, and nothing opens. */
export function leaveRun(ask: RunAsk): void {
  const celebrated = runMoment()?.step.at === 'celebrating';
  if (endRun(ask) && celebrated) {
    requestNudge('after_run', planHref(ask));
  }
}
