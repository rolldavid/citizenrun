import { LIMITS } from '@citizenrun/shared';
import type { DeclarationView } from '@citizenrun/shared';
import {
  getGetDeclarationQueryKey,
  getGetMeQueryKey,
  getGetOfficeQueryKey,
  getListMyDeclarationsInfiniteQueryKey,
  getListMyDeclarationsQueryKey,
  listMyDeclarations,
  runForOffice,
  withdrawDeclaration,
} from '@citizenrun/shared/api';
import { onlineManager } from '@tanstack/react-query';
import type { QueryClient } from '@tanstack/react-query';

import { requestNudge } from '@/features/nudges';
import { patchOfficeViewerEverywhere } from '@/features/office';
import { navigateTo } from '@/lib/navigation';
import { applyFeedPatch } from '@/lib/optimistic-feed';
import { reportActionFailure } from '@/lib/optimistic-failures';
import { askWithRuns, endRun, runMoment, stepRun } from '@/lib/run-request';
import type { RunAsk, RunStep } from '@/lib/run-request';
import { getSessionPresence } from '@/lib/session-state';
import { attempt, failureCode } from '@/lib/view-models/query';

import { forgetDeclaration } from './forget-declaration';

// What happens between a yes and the plan. The one place in the app that sends E-RUN-01.

/** The person's open runs, the most of them one read gives. */
const OPEN_RUNS = { status: 'open', limit: 50 } as const;
/** Runs read this short a time ago are not read again for a press. */
const RUNS_FRESH_MS = 30_000;
/** The longest a press waits for them. Past it the question opens, and the server's answer decides. */
const RUNS_WAIT_MS = 600;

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

/** The person's open runs from the server; null where they cannot be read. */
async function readRuns(client: QueryClient): Promise<readonly DeclarationView[] | null> {
  const read = await attempt(() => listMyDeclarations(OPEN_RUNS));
  if (!read.ok) {
    return null;
  }
  client.setQueryData(getListMyDeclarationsQueryKey(OPEN_RUNS), read.value);
  return read.value.items;
}

/** The runs as known now: as read a moment ago, or read now if that is quick. */
async function knownRuns(client: QueryClient): Promise<readonly DeclarationView[] | null> {
  const known = client.getQueryCache().find<Awaited<ReturnType<typeof listMyDeclarations>>>({
    queryKey: getListMyDeclarationsQueryKey(OPEN_RUNS),
    exact: true,
  });
  if (known?.state.data !== undefined && !known.isStaleByTime(RUNS_FRESH_MS)) {
    return known.state.data.items;
  }
  if (!onlineManager.isOnline()) {
    return null;
  }
  let wait: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => {
    wait = setTimeout(() => {
      resolve(null);
    }, RUNS_WAIT_MS);
  });
  const runs = await Promise.race([readRuns(client), late]);
  clearTimeout(wait);
  return runs;
}

/** True where the runs are as many as one account may have, so one is dropped first. */
export function atRunLimit(runs: readonly DeclarationView[] | null): boolean {
  return runs !== null && runs.length >= LIMITS.openRunsAtOnce;
}

/** Opens the question of a press, or the choice of a run to drop, once it is known which. */
export async function openRun(ask: RunAsk, client: QueryClient): Promise<void> {
  const runs = await knownRuns(client);
  const now = runMoment();
  if (now?.ask === ask && now.step.at === 'opening') {
    askWithRuns(ask, runs);
  }
}

/**
 * Drops one of more runs than an account may have today, as runs from before the limit can be. The
 * choice stays open with the ones that are left.
 */
async function dropOne(ask: RunAsk, run: DeclarationView, client: QueryClient): Promise<void> {
  const sent = await attempt(() => withdrawDeclaration(run.id));
  const code = sent.ok ? null : failureCode(sent.failure);
  if (code === null || code === 'not_found') {
    const left = runMoment()?.runs?.filter((other) => other.id !== run.id) ?? null;
    askWithRuns(ask, left);
    await forgetDeclaration(client, officeOf(run));
    return;
  }
  if (SILENT_CODES.has(code)) {
    endRun(ask);
  } else if (!stepRun(ask, { at: 'failed', reason: onlineManager.isOnline() ? code : 'offline' })) {
    reportActionFailure(code);
  }
}

function officeOf(run: DeclarationView): Parameters<typeof forgetDeclaration>[1] {
  return { declarationId: run.id, officeId: run.office.id, officeSlug: run.office.slug };
}

/**
 * After a new run that took the place of another. The server ends nothing when the new office was
 * already being run for, from another device: the other run is then still there.
 */
async function forgetDropped(run: DeclarationView, client: QueryClient): Promise<void> {
  const left = await readRuns(client);
  if (!(left?.some((other) => other.id === run.id) ?? false)) {
    await forgetDeclaration(client, officeOf(run));
  }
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
  const { runs } = now;
  const limited = atRunLimit(runs);
  const dropped = limited ? runs?.find((run) => run.id === now.chosen) : undefined;
  if (limited && dropped === undefined) {
    return;
  }
  if (!onlineManager.isOnline()) {
    stepRun(ask, { at: 'failed', reason: 'offline' });
    return;
  }
  stepRun(ask, { at: 'sending' });
  if (dropped !== undefined && runs !== null && runs.length > LIMITS.openRunsAtOnce) {
    await dropOne(ask, dropped, client);
    return;
  }
  const { office } = ask;
  const cache = client.getQueryCache();
  // The record of who is here: another one after the answer is another person.
  const person = cache.find({ queryKey: getGetMeQueryKey() });
  // No ballot line: it is chosen in the plan. An empty body still: the client sends a JSON content
  // type, and the API reads no body under it as a malformed request.
  const sent = await attempt(() =>
    runForOffice(office.id, dropped === undefined ? {} : { insteadOf: dropped.id }),
  );
  if (
    getSessionPresence() !== 'present' ||
    (person !== undefined && cache.find({ queryKey: getGetMeQueryKey() }) !== person)
  ) {
    endRun(ask);
    return;
  }

  if (!sent.ok) {
    const code = failureCode(sent.failure);
    // More runs than this device knew of, or the one to drop is gone: the choice is made again.
    if (code === 'run_limit_reached' || (code === 'not_found' && dropped !== undefined)) {
      const left = await readRuns(client);
      const gone = left !== null && !left.some((run) => run.id === dropped?.id);
      if (
        (atRunLimit(left) && (code === 'run_limit_reached' || gone)) ||
        (code === 'not_found' && gone)
      ) {
        askWithRuns(ask, left);
        return;
      }
    }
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
  if (dropped !== undefined) {
    void forgetDropped(dropped, client);
  }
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
