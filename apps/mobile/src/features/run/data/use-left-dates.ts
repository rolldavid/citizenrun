import type { DeclarationView } from '@citizenrun/shared';
import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';

import { holdSession } from '@/lib/session-generation';
import { getSessionPresence, useSessionPresence } from '@/lib/session-state';
import { calendar } from '@/platform/calendar';

import { endedRuns } from './ended-runs';
import { onLeftDates, removeRunDates } from './left-dates';
import type { LeftDates } from './left-dates';

/**
 * Whether the run ended with its election and not by the person: its reports may be due after the vote,
 * so its dates stay. The one day is in UTC and the other a local one, which west of Greenwich can keep
 * the dates of a run stopped on the evening before the vote.
 */
function endedWithElection({ electionDate, endedAt }: DeclarationView): boolean {
  return electionDate !== null && endedAt !== null && endedAt.slice(0, 10) >= electionDate;
}

/**
 * Takes away the dates of runs that ended on the website or on another device. Only a run the server
 * names as over counts: one it does not name may be of another account on this phone.
 */
async function removeDatesOfEndedRuns(): Promise<void> {
  const dated = await calendar.runsWithDates();
  if (dated.length === 0 || getSessionPresence() !== 'present') {
    return;
  }
  const isStillHere = holdSession();
  try {
    for (const run of await endedRuns()) {
      if (dated.includes(run.id) && !endedWithElection(run)) await removeRunDates(run, isStillHere);
    }
  } catch {
    // dropped: asked again when the app is next shown
  }
}

/**
 * Deletes what earlier withdrawals left and the dates of runs that ended elsewhere, and calls `onLeft`
 * when something stays.
 */
export function useLeftDates(onLeft: (left: LeftDates) => void): void {
  const latest = useRef(onLeft);
  const isPresent = useSessionPresence() === 'present';
  useEffect(() => {
    latest.current = onLeft;
  });
  useEffect(
    () =>
      onLeftDates((left) => {
        latest.current(left);
      }),
    [],
  );
  useEffect(() => {
    if (!calendar.updatesSupported) return;
    void calendar.finishRemovals();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state !== 'active') return;
      void calendar.finishRemovals();
      void removeDatesOfEndedRuns();
    });
    return () => {
      subscription.remove();
    };
  }, []);
  useEffect(() => {
    if (isPresent && calendar.updatesSupported) void removeDatesOfEndedRuns();
  }, [isPresent]);
}
