import { LIMITS } from '@citizenrun/shared';
import type { DeclarationView } from '@citizenrun/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';

import { chooseRunToDrop } from '@/lib/run-request';
import type { RunMoment } from '@/lib/run-request';

import { onAnyKey } from '../data/any-key';
import {
  atRunLimit,
  canTryAgain,
  confirmRun,
  declineRun,
  endCelebration,
  openRun,
} from '../data/run-flow';

export type RunMomentActions = {
  onYes: () => void;
  onClose: () => void;
  onCelebrated: () => void;
  onAnyKey: (onKey: () => void) => () => void;
  /** False where the server refused for good: another press would be refused too. */
  again: boolean;
  onChoose: (declarationId: string) => void;
  /** The runs to choose one from, where they are as many as one account may have. */
  toDrop: readonly DeclarationView[] | null;
  /** True where this run makes as many as one account may have. */
  last: boolean;
};

/** What the question and the celebration of one ask can do. */
export function useRunMomentActions({ ask, step, runs }: RunMoment): RunMomentActions {
  const client = useQueryClient();
  const opening = step.at === 'opening';
  useEffect(() => {
    if (opening) void openRun(ask, client);
  }, [opening, ask, client]);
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
    onChoose: (declarationId) => {
      chooseRunToDrop(ask, declarationId);
    },
    toDrop: atRunLimit(runs) ? runs : null,
    last: runs?.length === LIMITS.openRunsAtOnce - 1,
    again: step.at !== 'failed' || canTryAgain(step.reason),
  };
}

export { leaveRun } from '../data/run-flow';
