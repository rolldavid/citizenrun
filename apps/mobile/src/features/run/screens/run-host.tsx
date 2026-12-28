import { usePathname } from 'expo-router';
import { useEffect } from 'react';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';

import { onDemand } from '@/lib/on-demand';
import { askToRun, endRun, useRunMoment, useRunOffered } from '@/lib/run-request';
import { useSessionPresence } from '@/lib/session-state';
import { showToast } from '@/ui/components/toast';

import { useLeftDates } from '../view-models/use-left-dates';
import type { LeftDates } from '../view-models/use-left-dates';

// Loaded when a page with a Run button is quiet, or on the press if that comes first, so the
// question, the celebration, the drawings of the offices and all that decides when they stand stay
// off every route's first load.
const hostCode = onDemand(async () => {
  const { loadRunMomentHost } = await import('./run-moment-loader');
  return loadRunMomentHost();
});

export type RunHostProps = {
  /** The host inside the plan's own sheet, which a phone's system draws over everything at the root. */
  inPlanSheet?: boolean;
};

/**
 * What every route loads of the question before a run and of the celebration after it. Their code is
 * fetched ahead of the press for a person with an account; a visitor's press opens the sign-up
 * instead. Where it does not arrive the press is let go and a toast offers it again.
 */
export function RunHost({ inPlanSheet = false }: RunHostProps): JSX.Element | null {
  const { t } = useTranslation(['common', 'errors']);
  const moment = useRunMoment();
  const path = usePathname();
  const { parts, failed, retry } = hostCode.useParts(moment !== null);
  const offered = useRunOffered();
  const present = useSessionPresence() === 'present';
  hostCode.useAhead(offered && present);

  const sayLeft = (left: LeftDates): void => {
    showToast({
      kind: 'warning',
      text: left === 'left' ? t('common:device.calendar.left') : t('common:device.calendar.kept'),
      testID: 'run.calendar-left',
    });
  };
  useLeftDates(inPlanSheet ? null : sayLeft);

  // The person left before the code was there: nothing opens when they come back.
  useEffect(() => {
    if (parts === null && moment !== null && path !== moment.ask.path && path !== moment.from) {
      endRun(moment.ask);
    }
  }, [parts, moment, path]);

  useEffect(() => {
    if (!failed || moment === null) return;
    const { ask } = moment;
    // The next press asks for the code again.
    retry();
    // False where the host of the plan's sheet has said it already.
    if (!endRun(ask)) return;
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
  }, [failed, moment, retry, t]);

  return parts === null ? null : <parts.RunMomentHost inPlanSheet={inPlanSheet} />;
}
