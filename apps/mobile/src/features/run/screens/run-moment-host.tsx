import { usePathname } from 'expo-router';
import { useEffect, useState } from 'react';
import type { JSX } from 'react';

import { drawsRouteSheet } from '@/lib/navigation';
import { useRunMoment } from '@/lib/run-request';
import type { RunMoment } from '@/lib/run-request';
import { useSessionPresence } from '@/lib/session-state';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';

import { RunMoment as DrawnMoment } from '../components/run-moment';
import { leaveRun } from '../view-models/use-run-moment-actions';

const PLAN_PATH = /^\/office\/[^/]+\/run$/;

type RunMomentHostProps = {
  /** The host inside the plan's own sheet, which a phone's system draws over everything at the root. */
  inPlanSheet: boolean;
};

/**
 * The one place that asks before a run and celebrates it after, over whatever screen the press was
 * made on. An ask belongs to its page: it waits until the page is there, and goes with it.
 */
export function RunMomentHost({ inPlanSheet }: RunMomentHostProps): JSX.Element | null {
  const moment = useRunMoment();
  const path = usePathname();
  const present = useSessionPresence() === 'present';
  const { breakpoint } = useBreakpoint();
  const underPlan =
    moment !== null &&
    PLAN_PATH.test(moment.ask.path) &&
    breakpoint === 'compact' &&
    !drawsRouteSheet();
  const mine = moment !== null && underPlan === inPlanSheet;
  const here = moment !== null && moment.ask.path === path;

  // What is drawn: the last moment stays while it leaves.
  const [shown, setShown] = useState<RunMoment | null>(null);
  if (mine && here && moment !== shown) {
    setShown(moment);
  }

  const ask = mine ? moment.ask : null;

  // The page of the ask was there and is no more.
  const [arrived, setArrived] = useState<RunMoment['ask'] | null>(null);
  if (ask !== null && here && arrived !== ask) {
    setArrived(ask);
  }
  // Or the person was on the way to it and went somewhere else.
  const elsewhere = moment !== null && moment.from !== path;
  const left = ask !== null && ((!here && (arrived === ask || elsewhere)) || !present);
  useEffect(() => {
    if (left) leaveRun(ask);
  }, [left, ask]);

  if (shown === null) return null;
  return <DrawnMoment moment={shown} open={mine && here && shown.ask === moment.ask} />;
}
