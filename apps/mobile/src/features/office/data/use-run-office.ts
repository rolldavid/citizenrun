import type { OfficeSummary } from '@citizenrun/shared';
import { useCallback, useMemo } from 'react';

import { currentPath, navigateTo } from '@/lib/navigation';
import { askForAccount } from '@/lib/pending-action';
import { askToRun, runMoment } from '@/lib/run-request';
import { useSessionPresence } from '@/lib/session-state';
import type { SignUpSubject } from '@/lib/view-models/sign-up.types';

export type RunOffice = {
  /**
   * `subject` is what the sign-up prompt shows a visitor; without one their press opens sign-in.
   * `onRan` is called once, when the server has said yes.
   */
  run: (
    office: OfficeSummary,
    options: { openPlan: boolean; subject?: SignUpSubject | null; onRan?: () => void },
  ) => void;
};

/**
 * Run on an office, the one helper every Run button uses. It sends nothing: a visitor is asked for an
 * account, a person who is running already gets their plan, and everyone else is asked first
 * (RunHost), whose yes is the only thing that starts a run.
 */
export function useRunOffice(): RunOffice {
  const signedIn = useSessionPresence() === 'present';
  const run = useCallback<RunOffice['run']>(
    (office, { openPlan, subject, onRan }) => {
      if (!signedIn) {
        askForAccount(
          { kind: 'run', officeId: office.id, slug: office.slug },
          subject === undefined ? {} : { subject },
        );
        return;
      }
      // The key that ends a celebration can press the button behind it, which has the focus again.
      if (runMoment()?.step.at === 'celebrating') {
        return;
      }
      if (office.viewer.running) {
        const plan = `/office/${office.slug}/run`;
        if (openPlan && currentPath() !== plan) {
          navigateTo(plan);
        }
        return;
      }
      askToRun({ office, path: currentPath(), openPlan, onRan: onRan ?? null });
    },
    [signedIn],
  );
  return useMemo(() => ({ run }), [run]);
}
