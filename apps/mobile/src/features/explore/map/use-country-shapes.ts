// MAP-country: the shapes of the states, asked for until they are here. Without them the whole country
// shows nothing that could be pressed.
import { loadStatePaths, useStatePaths } from '@citizenrun/cards';
import { useEffect } from 'react';

import type { StatePaths } from './country';

/** How long after one try the shapes are asked for again. */
const AGAIN_MS = 5000;

/** The shapes, or null until they are here: tried again every few seconds, and at once when the network is back. */
export function useCountryShapes(wanted: boolean, isOffline: boolean): StatePaths | null {
  const paths = useStatePaths(wanted);
  const isMissing = wanted && paths === null;
  useEffect(() => {
    if (!isMissing || isOffline) return;
    void loadStatePaths();
    const timer = setInterval(() => void loadStatePaths(), AGAIN_MS);
    return () => {
      clearInterval(timer);
    };
  }, [isMissing, isOffline]);
  return paths;
}
