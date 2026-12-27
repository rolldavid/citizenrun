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
import type { ApiFailure } from '@/lib/view-models/query';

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

/** The person's open run for the office that is asked about, where the runs hold one. */
function runOfAsk(
  ask: RunAsk,
  runs: readonly DeclarationView[] | null,
): DeclarationView | undefined {
  return runs?.find((run) => run.office.id === ask.office.id);
}

/** Every place the office is cached in reads Running, and the lists of the person's runs are read again. */
function markRunning(ask: RunAsk, declarationId: string, client: QueryClient): void {
  const { id } = ask.office;
  patchOfficeViewerEverywhere(client, id, { running: true, declarationId });
  applyFeedPatch(client, { entity: 'office', id, running: true });
  void client.invalidateQueries({ queryKey: getListMyDeclarationsQueryKey() });
  void client.invalidateQueries({ queryKey: getListMyDeclarationsInfiniteQueryKey() });
}

/** The person runs for the office already, from another device: nothing is asked, and the plan opens. */
function showPlanInstead(ask: RunAsk, run: DeclarationView, client: QueryClient): void {
  markRunning(ask, run.id, client);
  if (endRun(ask) && ask.openPlan) {
    navigateTo(planHref(ask));
  }
}

/** Opens the question of a press, or the choice of a run to drop, once it is known which. */
export async function openRun(ask: RunAsk, client: QueryClient): Promise<void> {
  const runs = await knownRuns(client);
  const now = runMoment();
  if (now?.ask !== ask || now.step.at !== 'opening') {
    return;
  }
  const own = runOfAsk(ask, runs);
  if (own === undefined) {
    askWithRuns(ask, runs);
  } else {
    showPlanInstead(ask, own, client);
  }
}

/** Says a failure in the question, or by a toast where its page was left while it waited. */
function sayFailure(ask: RunAsk, reason: FailureReason): void {
  if (!stepRun(ask, { at: 'failed', reason })) {
    reportActionFailure(reason === 'offline' || reason === 'lost' ? 'unavailable' : reason);
  }
}

/** True where the request may have done its work all the same: no answer came, or the server broke. */
function mayHaveWorked(failure: ApiFailure): boolean {
  return failure.kind !== 'api' || failure.status >= 500;
}

/** What to say of a request that may have worked, once the runs were read again. */
function reasonOf(failure: ApiFailure, runs: readonly DeclarationView[] | null): FailureReason {
  return failure.kind !== 'api' && runs === null ? 'lost' : failureCode(failure);
}

/**
 * Drops one of more runs than an account may have today, as runs from before the limit can be. The
 * choice stays open with the ones that are left. The runs are read first: a run is dropped only to
 * make room for an office the person does not run for yet.
 */
async function dropOne(
  ask: RunAsk,
  run: DeclarationView,
  client: QueryClient,
  stillThem: () => boolean,
): Promise<void> {
  const isIt = (other: DeclarationView): boolean => other.id === run.id;
  const before = await readRuns(client);
  if (!stillThem()) {
    endRun(ask);
    return;
  }
  if (before === null) {
    sayFailure(ask, onlineManager.isOnline() ? 'unavailable' : 'offline');
    return;
  }
  const own = runOfAsk(ask, before);
  if (own !== undefined) {
    showPlanInstead(ask, own, client);
    return;
  }
  if (!before.some(isIt) || before.length <= LIMITS.openRunsAtOnce) {
    askWithRuns(ask, before);
    return;
  }

  const sent = await attempt(() => withdrawDeclaration(run.id));
  const code = sent.ok ? null : failureCode(sent.failure);
  const after = sent.ok || !mayHaveWorked(sent.failure) ? null : await readRuns(client);
  if (!stillThem()) {
    endRun(ask);
    return;
  }
  if (code === null || code === 'not_found' || (after !== null && !after.some(isIt))) {
    askWithRuns(ask, after ?? before.filter((other) => !isIt(other)));
    await forgetDeclaration(client, officeOf(run));
    return;
  }
  if (SILENT_CODES.has(code)) {
    endRun(ask);
    return;
  }
  sayFailure(ask, sent.ok ? code : reasonOf(sent.failure, after));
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

/** The run stands: everything says so, and it is celebrated. */
function started(
  ask: RunAsk,
  declarationId: string,
  dropped: DeclarationView | undefined,
  client: QueryClient,
): void {
  markRunning(ask, declarationId, client);
  if (dropped !== undefined) {
    void forgetDropped(dropped, client);
  }
  ask.onRan?.();
  if (!stepRun(ask, { at: 'celebrating' })) {
    requestNudge('after_run', planHref(ask));
  }
}

/**
 * The yes. Not optimistic: nothing reads Running before the server has answered. Two quick presses
 * send one request, because the first one moves the ask on at once. Where no answer comes the runs
 * say what became of it.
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
  const cache = client.getQueryCache();
  // The record of who is here: another one after the answer is another person.
  const person = cache.find({ queryKey: getGetMeQueryKey() });
  const stillThem = (): boolean =>
    getSessionPresence() === 'present' &&
    (person === undefined || cache.find({ queryKey: getGetMeQueryKey() }) === person);
  if (dropped !== undefined && runs !== null && runs.length > LIMITS.openRunsAtOnce) {
    await dropOne(ask, dropped, client, stillThem);
    return;
  }
  const { office } = ask;
  // No ballot line: it is chosen in the plan. An empty body still: the client sends a JSON content
  // type, and the API reads no body under it as a malformed request.
  const sent = await attempt(() =>
    runForOffice(office.id, dropped === undefined ? {} : { insteadOf: dropped.id }),
  );
  if (!stillThem()) {
    endRun(ask);
    return;
  }
  if (sent.ok) {
    // A 201, or the 200 of the declaration that was open already.
    const { declaration } = sent.value;
    client.setQueryData(getGetDeclarationQueryKey(declaration.id), sent.value);
    started(ask, declaration.id, dropped, client);
    return;
  }

  const code = failureCode(sent.failure);
  const unsure = mayHaveWorked(sent.failure);
  // More runs than this device knew of, or the one to drop is gone.
  const moved = code === 'run_limit_reached' || (code === 'not_found' && dropped !== undefined);
  const left = unsure || moved ? await readRuns(client) : null;
  if (!stillThem()) {
    endRun(ask);
    return;
  }
  const own = runOfAsk(ask, left);
  if (own !== undefined) {
    if (unsure) {
      started(ask, own.id, dropped, client);
    } else {
      showPlanInstead(ask, own, client);
    }
    return;
  }
  const gone = left !== null && !left.some((run) => run.id === dropped?.id);
  if (
    (code === 'run_limit_reached' && atRunLimit(left)) ||
    (code === 'not_found' && moved && gone)
  ) {
    // The choice is made again, or the question comes back where there is room now.
    askWithRuns(ask, left);
    return;
  }
  if (REFRESHING_CODES.has(code)) {
    void client.invalidateQueries({ queryKey: getGetOfficeQueryKey(office.slug) });
  }
  if (SILENT_CODES.has(code)) {
    endRun(ask);
    return;
  }
  sayFailure(ask, reasonOf(sent.failure, left));
}

/** Not now: nothing was sent. While the server is being asked the question cannot be left this way. */
export function declineRun(ask: RunAsk): void {
  if (runMoment()?.step.at !== 'sending') {
    endRun(ask);
  }
}

/**
 * Closed while the server still had not answered after a long wait. The request goes on: its answer
 * is taken in when it comes, and until then the next press reads the runs and the office anew.
 */
export function stopWaiting(ask: RunAsk, client: QueryClient): void {
  if (!endRun(ask)) {
    return;
  }
  void client.invalidateQueries({ queryKey: getListMyDeclarationsQueryKey() });
  void client.invalidateQueries({ queryKey: getListMyDeclarationsInfiniteQueryKey() });
  void client.invalidateQueries({ queryKey: getGetOfficeQueryKey(ask.office.slug) });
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
