import { ctx as routeContext } from 'expo-router/_ctx';
import { useEffect } from 'react';

import { loadRoomReady } from './room-ready-loader';
import { loadThreadReady } from './thread-ready-loader';

// From app/, as the router names its files.
const ROUTE_FILES = [
  './messages/[id].tsx',
  './messages/discussion/[id].tsx',
  './messages/group/[id].tsx',
];

/**
 * On the web a route's code, and then what draws a ready thread, arrive when a thread first opens.
 * Both are fetched with the inbox, so a press on a row leaves no blank page behind it. Code that
 * does not come is asked for again by the thread itself.
 */
export function useThreadCode(): void {
  useEffect(() => {
    for (const file of ROUTE_FILES) {
      Promise.resolve(file)
        .then(routeContext)
        .catch(() => undefined);
    }
    loadThreadReady().catch(() => undefined);
    loadRoomReady().catch(() => undefined);
  }, []);
}
