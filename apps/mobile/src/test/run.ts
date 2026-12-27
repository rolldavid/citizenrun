import { act } from '@testing-library/react';

import { confirmRun, endCelebration } from '@/features/run/data/run-flow';
import { runPendingAction } from '@/features/system/data/pending-action-runner';
import { askWithRuns, runMoment } from '@/lib/run-request';
import type { RunAsk, RunStep } from '@/lib/run-request';
import { fixtureMe } from '@/lib/view-models/__fixtures__/common';
import { queryClient } from '@/platform/query-client';

/** Opens the question of a press without its host, as for someone whose runs are not known. */
function open(ask: RunAsk): void {
  if (runMoment()?.step.at === 'opening') askWithRuns(ask, null);
}

/** Says yes to the question that is open, and waits for the server's answer; the step it led to. */
export async function sayYes(): Promise<RunStep | null> {
  const ask = runMoment()?.ask;
  if (ask === undefined) throw new Error('no question about a run is open');
  await act(async () => {
    open(ask);
    await confirmRun(ask, queryClient.get());
  });
  return runMoment()?.step ?? null;
}

/** Says yes to the question that is open, and does not wait: what waits for the server's answer. */
export function sayYesWithoutWaiting(): Promise<void> {
  const ask = runMoment()?.ask;
  if (ask === undefined) throw new Error('no question about a run is open');
  let answered: Promise<void> = Promise.resolve();
  act(() => {
    open(ask);
    answered = confirmRun(ask, queryClient.get());
  });
  return answered;
}

/** Lets the celebration go, as its own time does. */
export function finishCelebration(): void {
  const moment = runMoment();
  if (moment?.step.at !== 'celebrating') throw new Error('no run is celebrated');
  act(() => {
    endCelebration(moment.ask);
  });
}

/** Goes on with what the person pressed before the sign-in, as the app does once their account is read. */
export async function finishSignIn(): Promise<void> {
  await act(async () => {
    await runPendingAction(fixtureMe(), queryClient.get());
  });
}
