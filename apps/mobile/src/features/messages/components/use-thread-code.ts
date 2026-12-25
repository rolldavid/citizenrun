import { ctx as routeContext } from 'expo-router/_ctx';
import { useEffect } from 'react';

import { loadThreadReady } from './thread-ready-loader';

// From app/, as the router names its files.
const THREAD_ROUTE_FILE = './messages/[id].tsx';

/**
 * On the web a route's code, and then what draws a ready thread, arrive when a thread first opens.
 * Both are fetched with the inbox, so a press on a row leaves no blank page behind it. Code that
 * does not come is asked for again by the thread itself.
 */
export function useThreadCode(): void {
  useEffect(() => {
    Promise.resolve(THREAD_ROUTE_FILE)
      .then(routeContext)
      .catch(() => undefined);
    loadThreadReady().catch(() => undefined);
  }, []);
}
