import { motion } from '@citizenrun/shared';
import type { OfficeSummary } from '@citizenrun/shared';
import {
  getGetDeclarationQueryKey,
  getGetOfficeQueryKey,
  getListMyDeclarationsInfiniteQueryKey,
  getListMyDeclarationsQueryKey,
  runForOffice,
} from '@citizenrun/shared/api';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { requestNudge } from '@/features/nudges';
import { navigateTo } from '@/lib/navigation';
import { reportActionFailure } from '@/lib/optimistic-failures';
import { askForAccount } from '@/lib/pending-action';
import { useSessionPresence } from '@/lib/session-state';
import { failureCode, readApiFailure, useIsOnline } from '@/lib/view-models/query';
import type { SignUpSubject } from '@/lib/view-models/sign-up.types';

import { patchOfficeViewerEverywhere } from './office-cache';

export type RunOfficeTarget = Pick<OfficeSummary, 'id' | 'slug' | 'viewer'>;

export type RunOffice = {
  /** `subject` is what the sign-up prompt shows a visitor; without one their press opens sign-in. */
  run: (
    office: RunOfficeTarget,
    options: { openPlan: boolean; subject?: SignUpSubject | null },
  ) => void;
  /** The office whose E-RUN-01 is in flight. */
  pendingOfficeId: string | null;
};

/** MO-run: the plan opens once the "Running" stamp has reached its target; 120 ms also covers the reduced-motion fade. */
export const RUN_PLAN_OPEN_DELAY_MS: number = motion.duration.fade;

function planHref(slug: string): string {
  return `/office/${slug}/run`;
}

/** Codes after which the office page reads the office again, so its Run slot shows why. */
const REFRESHING_CODES = new Set(['office_retired', 'office_not_runnable', 'not_found']);
/** Codes the app's fixed paths already handle; no toast. */
const SILENT_CODES = new Set(['unauthenticated', 'upgrade_required']);

/**
 * Run on an office, the one helper every action row uses (E-RUN-01). Not optimistic: nothing
 * changes until the server answers; then the office reads Running everywhere it is cached.
 */
export function useRunOffice(): RunOffice {
  const client = useQueryClient();
  const signedIn = useSessionPresence() === 'present';
  const online = useIsOnline();
  const [pendingOfficeId, setPendingOfficeId] = useState<string | null>(null);
  // The offices with a request in flight, read at press time so two quick presses send one request.
  const inFlight = useRef(new Set<string>());
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>());
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    const pending = timers.current;
    return () => {
      mounted.current = false;
      for (const timer of pending) {
        clearTimeout(timer);
      }
      pending.clear();
    };
  }, []);

  const openPlanLater = useCallback((slug: string) => {
    const timer = setTimeout(() => {
      timers.current.delete(timer);
      navigateTo(planHref(slug));
    }, RUN_PLAN_OPEN_DELAY_MS);
    timers.current.add(timer);
  }, []);

  const run = useCallback(
    (office: RunOfficeTarget, options: { openPlan: boolean; subject?: SignUpSubject | null }) => {
      if (!signedIn) {
        // A signed-out press sends no request: the visitor is asked, and the Run is finished after.
        askForAccount(
          { kind: 'run', officeId: office.id, slug: office.slug },
          options.subject === undefined ? {} : { subject: options.subject },
        );
        return;
      }
      if (office.viewer.running) {
        if (options.openPlan) {
          navigateTo(planHref(office.slug));
        }
        return;
      }
      if (!online || inFlight.current.has(office.id)) {
        return;
      }
      inFlight.current.add(office.id);
      setPendingOfficeId(office.id);
      const settle = (): void => {
        inFlight.current.delete(office.id);
        if (mounted.current) {
          setPendingOfficeId((current) => (current === office.id ? null : current));
        }
      };
      // An empty body: the ballot line is chosen in the plan. The client always sends a JSON
      // content type, and the API reads no body under it as a malformed request.
      runForOffice(office.id, {}).then(
        (detail) => {
          settle();
          // A 201 or the 200 of the open declaration; asked before the plan can first render.
          requestNudge('after_run', planHref(office.slug));
          client.setQueryData(getGetDeclarationQueryKey(detail.declaration.id), detail);
          patchOfficeViewerEverywhere(client, office.id, {
            running: true,
            declarationId: detail.declaration.id,
          });
          void client.invalidateQueries({ queryKey: getListMyDeclarationsQueryKey() });
          void client.invalidateQueries({ queryKey: getListMyDeclarationsInfiniteQueryKey() });
          if (options.openPlan && mounted.current) {
            openPlanLater(office.slug);
          }
        },
        (error: unknown) => {
          settle();
          const code = failureCode(readApiFailure(error));
          if (REFRESHING_CODES.has(code)) {
            void client.invalidateQueries({ queryKey: getGetOfficeQueryKey(office.slug) });
          }
          if (!SILENT_CODES.has(code)) {
            reportActionFailure(code);
          }
        },
      );
    },
    [client, signedIn, online, openPlanLater],
  );

  return useMemo(() => ({ run, pendingOfficeId }), [run, pendingOfficeId]);
}
