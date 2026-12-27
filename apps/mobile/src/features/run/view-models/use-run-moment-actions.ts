import { useQueryClient } from '@tanstack/react-query';

import type { RunAsk, RunStep } from '@/lib/run-request';

import { onAnyKey } from '../data/any-key';
import { canTryAgain, confirmRun, declineRun, endCelebration } from '../data/run-flow';

export type RunMomentActions = {
  onYes: () => void;
  onClose: () => void;
  onCelebrated: () => void;
  onAnyKey: (onKey: () => void) => () => void;
  /** False where the server refused for good: another press would be refused too. */
  again: boolean;
};

/** What the question and the celebration of one ask can do. */
export function useRunMomentActions(ask: RunAsk, step: RunStep): RunMomentActions {
  const client = useQueryClient();
  return {
    onYes: () => {
      void confirmRun(ask, client);
    },
    onClose: () => {
      declineRun(ask);
    },
    onCelebrated: () => {
      endCelebration(ask);
    },
    onAnyKey,
    again: step.at !== 'failed' || canTryAgain(step.reason),
  };
}

export { leaveRun } from '../data/run-flow';
