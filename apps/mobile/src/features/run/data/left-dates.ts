import { listMyDeclarations } from '@citizenrun/shared/api';
import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';

import { getSessionPresence, useSessionPresence } from '@/lib/session-state';
import { calendar } from '@/platform/calendar';

// The phone's events of a run that has ended (D-172). Android deletes them, and what it cannot delete now
// waits until the app is opened or shown again; iOS and the web do nothing.

/** `left`: the app tries again. `kept`: only the person can delete them. */
export type LeftDates = 'left' | 'kept';

const listeners = new Set<(left: LeftDates) => void>();

/** The person's runs that are over, the latest first and the most one read gives. */
const ENDED_RUNS = { status: 'ended', limit: 50 } as const;

/** Takes the phone's events of an ended run away. Nothing waits for it. */
export async function removeRunDates(declarationId: string): Promise<void> {
  const outcome = await calendar.removeDeclarationEvents(declarationId);
  if (outcome === 'left' || outcome === 'kept') {
    for (const listener of [...listeners]) listener(outcome);
  }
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
  try {
    const { items } = await listMyDeclarations(ENDED_RUNS);
    for (const { id } of items) {
      if (dated.includes(id)) await removeRunDates(id);
    }
  } catch {
    // dropped: asked again when the app is next shown
  }
}

/**
 * Deletes what earlier withdrawals left and the dates of runs that ended elsewhere, and calls `onLeft`
 * when something stays. Null where another host of the app does it.
 */
export function useLeftDates(onLeft: ((left: LeftDates) => void) | null): void {
  const latest = useRef(onLeft);
  const isHost = onLeft !== null;
  const isPresent = useSessionPresence() === 'present';
  useEffect(() => {
    latest.current = onLeft;
  });
  useEffect(() => {
    if (!isHost || !calendar.updatesSupported) return;
    const tell = (left: LeftDates): void => {
      latest.current?.(left);
    };
    listeners.add(tell);
    void calendar.finishRemovals();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state !== 'active') return;
      void calendar.finishRemovals();
      void removeDatesOfEndedRuns();
    });
    return () => {
      listeners.delete(tell);
      subscription.remove();
    };
  }, [isHost]);
  useEffect(() => {
    if (isHost && isPresent && calendar.updatesSupported) void removeDatesOfEndedRuns();
  }, [isHost, isPresent]);
}
