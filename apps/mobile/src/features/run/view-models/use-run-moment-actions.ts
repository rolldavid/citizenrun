import { LIMITS } from '@citizenrun/shared';
import type { DeclarationView } from '@citizenrun/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';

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
  stopWaiting,
} from '../data/run-flow';

/** After this long without an answer the question may be closed; the request goes on. */
const LONG_WAIT_MS = 10_000;

export type RunMomentActions = {
  onYes: () => void;
  onClose: () => void;
  onCelebrated: () => void;
  onAnyKey: (onKey: () => void) => () => void;
  /** False where the server refused for good: another press would be refused too. */
  again: boolean;
  /** True where the answer has not come for so long that the question may be closed. */
  slow: boolean;
  onChoose: (declarationId: string) => void;
  /** The runs to choose one from, where they are as many as one account may have. */
  toDrop: readonly DeclarationView[] | null;
  /** True where the yes only drops one of more runs than may be, and starts none. */
  dropsOnly: boolean;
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

  const sending = step.at === 'sending';
  const [slow, setSlow] = useState(false);
  if (!sending && slow) {
    setSlow(false);
  }
  useEffect(() => {
    if (!sending) return undefined;
    const waited = setTimeout(() => {
      setSlow(true);
    }, LONG_WAIT_MS);
    return () => {
      clearTimeout(waited);
    };
  }, [sending]);
  return {
    onYes: () => {
      void confirmRun(ask, client);
    },
    onClose: () => {
      if (sending && slow) stopWaiting(ask, client);
      else declineRun(ask);
    },
    onCelebrated: () => {
      endCelebration(ask);
    },
    onAnyKey,
    slow,
    onChoose: (declarationId) => {
      chooseRunToDrop(ask, declarationId);
    },
    toDrop: atRunLimit(runs) ? runs : null,
    dropsOnly: (runs?.length ?? 0) > LIMITS.openRunsAtOnce,
    last: runs?.length === LIMITS.openRunsAtOnce - 1,
    again: step.at !== 'failed' || canTryAgain(step.reason),
  };
}

export { leaveRun } from '../data/run-flow';
