import { usePathname } from 'expo-router';
import { useEffect, useState } from 'react';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';

import { drawsRouteSheet } from '@/lib/navigation';
import { onDemand } from '@/lib/on-demand';
import { askToRun, endRun, useRunMoment } from '@/lib/run-request';
import type { RunMoment } from '@/lib/run-request';
import { useSessionPresence } from '@/lib/session-state';
import { showToast } from '@/ui/components/toast';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';

// Loaded on the first press on Run, so the question, the celebration and the drawings of the offices
// stay off every route's first load.
const momentCode = onDemand(async () => {
  const [parts, flow] = await Promise.all([
    import('../components/run-moment'),
    import('../view-models/use-run-moment-actions'),
  ]);
  return { RunMoment: parts.RunMoment, leaveRun: flow.leaveRun };
});

const PLAN_PATH = /^\/office\/[^/]+\/run$/;

export type RunHostProps = {
  /** The host inside the plan's own sheet, which a phone's system draws over everything at the root. */
  inPlanSheet?: boolean;
};

/**
 * The one place that asks before a run and celebrates it after, over whatever screen the press was
 * made on. An ask belongs to its page: it waits until the page is there, and goes with it. Where the
 * code does not arrive the press is let go and a toast offers it again.
 */
export function RunHost({ inPlanSheet = false }: RunHostProps): JSX.Element | null {
  const { t } = useTranslation(['common', 'errors']);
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

  const { parts, failed, retry } = momentCode.useParts(mine);
  const ask = mine ? moment.ask : null;

  // The page of the ask was there and is no more.
  const [arrived, setArrived] = useState<RunMoment['ask'] | null>(null);
  if (ask !== null && here && arrived !== ask) {
    setArrived(ask);
  }
  // Or the person was on the way to it and went somewhere else.
  const [asked, setAsked] = useState<{ ask: RunMoment['ask']; path: string } | null>(null);
  if (ask !== null && asked?.ask !== ask) {
    setAsked({ ask, path });
  }
  const elsewhere = asked !== null && asked.ask === ask && asked.path !== path;
  const left = ask !== null && ((!here && (arrived === ask || elsewhere)) || !present);
  useEffect(() => {
    if (!left) return;
    if (parts === null) endRun(ask);
    else parts.leaveRun(ask);
  }, [left, ask, parts]);

  useEffect(() => {
    if (!failed || ask === null) return;
    endRun(ask);
    // The next press asks for the code again.
    retry();
    showToast({
      kind: 'error',
      text: t('errors:generic'),
      action: {
        label: t('common:ui.retry'),
        onPress: () => {
          askToRun(ask);
        },
        testID: 'run.question-missing-retry',
      },
      testID: 'run.question-missing',
    });
  }, [failed, ask, retry, t]);

  if (shown === null || parts === null) return null;
  return <parts.RunMoment moment={shown} open={mine && here && shown.ask === moment.ask} />;
}
