import { LIMITS, acrossSessionsInit, apiResponseStatus } from '@citizenrun/shared';
import type { DeclarationView } from '@citizenrun/shared';
import {
  getDeclaration,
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
import type { Query, QueryClient } from '@tanstack/react-query';

import { requestNudge } from '@/features/nudges';
import { patchOfficeViewerEverywhere } from '@/features/office';
import { navigateTo } from '@/lib/navigation';
import { applyFeedPatch } from '@/lib/optimistic-feed';
import { reportActionFailure } from '@/lib/optimistic-failures';
import { askWithRuns, endRun, runMoment, stepRun } from '@/lib/run-request';
import type { RunAsk, RunStep } from '@/lib/run-request';
import { holdSession } from '@/lib/session-generation';
import { getSessionPresence } from '@/lib/session-state';
import { attempt, failureCode } from '@/lib/view-models/query';
import type { ApiFailure } from '@/lib/view-models/query';

import { forgetDeclaration, forgetRunEvents } from './forget-declaration';

// What happens between a yes and the plan. The one place in the app that sends E-RUN-01.

/** The person's open runs, the most of them one read gives. */
const OPEN_RUNS = { status: 'open', limit: 50 } as const;
/** Runs read this short a time ago are not read again for a press. */
const RUNS_FRESH_MS = 30_000;
/** The longest a press waits for them. Past it the question opens, and the server's answer decides. */
const RUNS_WAIT_MS = 600;

/** A run no older than this, found after a lost answer, is the one that was asked for. */
const NEW_RUN_MS = 3 * 60_000;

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

/** The record of who is here: another one later is another person. */
function personOf(client: QueryClient): Query | undefined {
  return client.getQueryCache().find({ queryKey: getGetMeQueryKey() });
}

/** Runs the server was asked to drop and gave no answer about, each with the person who asked. */
const unanswered = new Map<string, { run: DeclarationView; person: Query | undefined }>();
/** Asks that sent a run and got no answer. */
const unsureAsks = new WeakSet<RunAsk>();
/** Asks whose office was not among the person's runs, so a run found later is one of the ask. */
const newAsks = new WeakSet<RunAsk>();
/** Runs whose start was reported already, by the id of the declaration. */
const reported = new Set<string>();

function forgetRun(run: DeclarationView, client: QueryClient): Promise<void> {
  unanswered.delete(run.id);
  return forgetDeclaration(
    client,
    { declarationId: run.id, officeId: run.office.id, officeSlug: run.office.slug },
    holdSession(),
  );
}

/** Clears what this device keeps of the runs that turn out to be dropped. */
function forgetUnanswered(left: readonly DeclarationView[], client: QueryClient): void {
  for (const { run, person } of [...unanswered.values()]) {
    if (person !== personOf(client)) {
      unanswered.delete(run.id);
    } else if (!left.some((other) => other.id === run.id)) {
      if (left.some((other) => other.office.id === run.office.id)) {
        // The person runs for the office again, so it stays as it is.
        unanswered.delete(run.id);
        void forgetRunEvents(run.id);
      } else {
        void forgetRun(run, client);
      }
    }
  }
}

/** The person's open runs from the server; null where they cannot be read. */
async function readRuns(client: QueryClient): Promise<readonly DeclarationView[] | null> {
  const read = await attempt(() => listMyDeclarations(OPEN_RUNS));
  if (!read.ok) {
    return null;
  }
  client.setQueryData(getListMyDeclarationsQueryKey(OPEN_RUNS), read.value);
  forgetUnanswered(read.value.items, client);
  return read.value.items;
}

/** The lists of the person's runs count as out of date from now on. */
function outdateRuns(client: QueryClient): void {
  void client.invalidateQueries({ queryKey: getListMyDeclarationsQueryKey() });
  void client.invalidateQueries({ queryKey: getListMyDeclarationsInfiniteQueryKey() });
}

/** The runs as read a moment ago; null where that is too long ago. */
function freshRuns(client: QueryClient): readonly DeclarationView[] | null {
  const known = client.getQueryCache().find<Awaited<ReturnType<typeof listMyDeclarations>>>({
    queryKey: getListMyDeclarationsQueryKey(OPEN_RUNS),
    exact: true,
  });
  if (known?.state.data !== undefined && !known.isStaleByTime(RUNS_FRESH_MS)) {
    return known.state.data.items;
  }
  return null;
}

/** What `reading` gives if that is quick, and null if it is not. */
async function ifQuick<T>(reading: Promise<T>): Promise<T | null> {
  let wait: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => {
    wait = setTimeout(() => {
      resolve(null);
    }, RUNS_WAIT_MS);
  });
  const read = await Promise.race([reading, late]);
  clearTimeout(wait);
  return read;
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

/** True where the run had just begun when the server described it: both times are the server's. */
function hadJustBegun(run: { createdAt: string }, plan: { generatedAt: string }): boolean {
  return Date.parse(plan.generatedAt) - Date.parse(run.createdAt) <= NEW_RUN_MS;
}

/** Whether a run found after a lost answer is new, asked of the server. False where it cannot be told. */
async function isNewRun(run: DeclarationView, client: QueryClient): Promise<boolean> {
  const read = await attempt(() => getDeclaration(run.id));
  if (!read.ok) {
    return false;
  }
  // The plan opens next, with this.
  client.setQueryData(getGetDeclarationQueryKey(run.id), read.value);
  return hadJustBegun(read.value.declaration, read.value.plan);
}

/** Every place the office is cached in reads Running, and the lists of the person's runs are read again. */
function markRunning(ask: RunAsk, declarationId: string, client: QueryClient): void {
  const { id } = ask.office;
  patchOfficeViewerEverywhere(client, id, { running: true, declarationId });
  applyFeedPatch(client, { entity: 'office', id, running: true });
  outdateRuns(client);
}

/** The person ran for the office already, from another device: nothing is celebrated, and the plan opens. */
function showPlanInstead(ask: RunAsk, run: DeclarationView, client: QueryClient): void {
  markRunning(ask, run.id, client);
  if (endRun(ask) && ask.openPlan) {
    navigateTo(planHref(ask));
  }
}

/** Opens the question of a press, or the choice of a run to drop, once it is known which. */
export async function openRun(ask: RunAsk, client: QueryClient): Promise<void> {
  const fresh = freshRuns(client);
  const reading =
    fresh === null && onlineManager.isOnline() ? readRuns(client) : Promise.resolve(fresh);
  const runs = await ifQuick(reading);
  const now = runMoment();
  if (now?.ask !== ask || now.step.at !== 'opening') {
    return;
  }
  const own = runOfAsk(ask, runs);
  if (own !== undefined) {
    showPlanInstead(ask, own, client);
    return;
  }
  askWithRuns(ask, runs);
  if (runs === null) {
    takeLateRuns(ask, await reading, client);
    if (unsureAsks.has(ask)) {
      // Read before the run was sent, and so no newer than what the lost answer made out of date.
      outdateRuns(client);
    }
  } else {
    newAsks.add(ask);
  }
}

/**
 * The runs came after the question had opened. The question stays as it is, since a press may be on
 * its way to it; only an office that is run for already ends it.
 */
function takeLateRuns(
  ask: RunAsk,
  runs: readonly DeclarationView[] | null,
  client: QueryClient,
): void {
  const now = runMoment();
  if (runs === null || now?.ask !== ask) {
    return;
  }
  const own = runOfAsk(ask, runs);
  if (own !== undefined && (now.step.at === 'asking' || now.step.at === 'failed')) {
    showPlanInstead(ask, own, client);
  } else if (own === undefined && now.step.at === 'asking') {
    newAsks.add(ask);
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

/**
 * A request that may have worked: the runs as last read are out of date whatever comes next, and
 * the run it was to drop is kept in mind until a read tells whether it is gone.
 */
function noteUnanswered(
  dropped: DeclarationView | undefined,
  person: Query | undefined,
  client: QueryClient,
): void {
  outdateRuns(client);
  if (dropped !== undefined) {
    unanswered.set(dropped.id, { run: dropped, person });
  }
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
  person: Query | undefined,
  stillThem: () => boolean,
): Promise<void> {
  const isIt = (other: DeclarationView): boolean => other.id === run.id;
  const before = await readRuns(client);
  if (!stillThem()) {
    endRun(ask);
    return;
  }
  // Closed, or its page was left, while the runs were read: nothing was sent, and nothing is.
  if (runMoment()?.ask !== ask) {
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

  const sent = await attempt(() => withdrawDeclaration(run.id, acrossSessionsInit({})));
  const code = sent.ok ? null : failureCode(sent.failure);
  if (!stillThem()) {
    endRun(ask);
    // The run has ended: its dates leave the phone, whoever is here now.
    if (code === null || code === 'not_found') await forgetRunEvents(run.id);
    return;
  }
  let after: readonly DeclarationView[] | null = null;
  if (!sent.ok && mayHaveWorked(sent.failure)) {
    noteUnanswered(run, person, client);
    after = await readRuns(client);
  }
  if (!stillThem()) {
    endRun(ask);
    return;
  }
  if (code === null || code === 'not_found') {
    askWithRuns(
      ask,
      before.filter((other) => !isIt(other)),
    );
    await forgetRun(run, client);
    return;
  }
  if (after !== null && !after.some(isIt)) {
    askWithRuns(ask, after);
    return;
  }
  if (SILENT_CODES.has(code)) {
    endRun(ask);
    return;
  }
  sayFailure(ask, sent.ok ? code : reasonOf(sent.failure, after));
}

/** The run stands: everything says so, and it is celebrated. It is reported once, whoever asked again. */
function started(ask: RunAsk, declarationId: string, client: QueryClient): void {
  markRunning(ask, declarationId, client);
  const isFirst = !reported.has(declarationId);
  if (isFirst) {
    reported.add(declarationId);
    ask.onRan?.();
  }
  // Not for a run that a later press has celebrated already.
  if (!stepRun(ask, { at: 'celebrating' }) && isFirst) {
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
  const person = personOf(client);
  const isSameSession = holdSession();
  const stillThem = (): boolean =>
    isSameSession() &&
    getSessionPresence() === 'present' &&
    (person === undefined || personOf(client) === person);
  if (dropped !== undefined && runs !== null && runs.length > LIMITS.openRunsAtOnce) {
    await dropOne(ask, dropped, client, person, stillThem);
    return;
  }
  const { office } = ask;
  // No ballot line: it is chosen in the plan. An empty body still: the client sends a JSON content
  // type, and the API reads no body under it as a malformed request.
  const sent = await attempt(() =>
    runForOffice(
      office.id,
      dropped === undefined ? {} : { insteadOf: dropped.id },
      acrossSessionsInit({}),
    ),
  );
  if (!stillThem()) {
    endRun(ask);
    // The run it took the place of has ended: its dates leave the phone, whoever is here now.
    if (sent.ok && dropped !== undefined && apiResponseStatus(sent.value) === 201) {
      await forgetRunEvents(dropped.id);
    }
    return;
  }
  if (sent.ok) {
    // A 201, or the 200 of the declaration that was open already. That one is of this ask only where
    // an earlier try got no answer.
    const { declaration } = sent.value;
    client.setQueryData(getGetDeclarationQueryKey(declaration.id), sent.value);
    const isNew = apiResponseStatus(sent.value) === 201;
    if (
      isNew ||
      (unsureAsks.has(ask) && (newAsks.has(ask) || hadJustBegun(declaration, sent.value.plan)))
    ) {
      started(ask, declaration.id, client);
    } else {
      requestNudge('after_run', planHref(ask));
      showPlanInstead(ask, declaration, client);
    }
    if (isNew && dropped !== undefined) {
      await forgetRun(dropped, client);
    } else if (unanswered.size > 0) {
      await readRuns(client);
    }
    return;
  }

  const code = failureCode(sent.failure);
  const unsure = mayHaveWorked(sent.failure);
  // More runs than this device knew of, or the one to drop is gone.
  const moved = code === 'run_limit_reached' || (code === 'not_found' && dropped !== undefined);
  if (unsure) {
    unsureAsks.add(ask);
    noteUnanswered(dropped, person, client);
  }
  const left = unsure || moved ? await readRuns(client) : null;
  if (!stillThem()) {
    endRun(ask);
    return;
  }
  const own = runOfAsk(ask, left);
  if (own !== undefined) {
    const isNew = unsure && (newAsks.has(ask) || (await isNewRun(own, client)));
    if (!stillThem()) {
      endRun(ask);
      return;
    }
    if (isNew) {
      started(ask, own.id, client);
    } else {
      if (unsure) {
        requestNudge('after_run', planHref(ask));
      }
      showPlanInstead(ask, own, client);
    }
    return;
  }
  if (left !== null) {
    newAsks.add(ask);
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
  outdateRuns(client);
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
