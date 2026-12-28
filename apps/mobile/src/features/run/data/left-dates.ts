import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';

import { calendar } from '@/platform/calendar';

// The phone's events of a run that has ended (D-172). Android deletes them, and what it cannot delete now
// waits until the app is opened or shown again; iOS and the web do nothing.

const listeners = new Set<() => void>();

/** Takes the phone's events of an ended run away. Nothing waits for it. */
export async function removeRunDates(declarationId: string): Promise<void> {
  if ((await calendar.removeDeclarationEvents(declarationId)) === 'left') {
    for (const listener of [...listeners]) listener();
  }
}

/**
 * Deletes what earlier withdrawals left, and calls `onLeft` when one leaves something. Null where
 * another host of the app does both.
 */
export function useLeftDates(onLeft: (() => void) | null): void {
  const latest = useRef(onLeft);
  const isHost = onLeft !== null;
  useEffect(() => {
    latest.current = onLeft;
  });
  useEffect(() => {
    if (!isHost || !calendar.updatesSupported) return;
    const tell = (): void => {
      latest.current?.();
    };
    listeners.add(tell);
    void calendar.finishRemovals();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void calendar.finishRemovals();
    });
    return () => {
      listeners.delete(tell);
      subscription.remove();
    };
  }, [isHost]);
}
