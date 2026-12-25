import { useEffect, useLayoutEffect } from 'react';

import { links } from '@/platform/links';

import { reportClientError } from './client-errors';

/**
 * Keeps the page that is open for a screen the phone has to start again, and reports a restart that
 * brought this one: the class of the failure, its static code and the route pattern, nothing else.
 */
export function useScreenRestart(path: string, route: string | null, started: boolean): void {
  // With the commit that shows the page: its views are what may fail next.
  useLayoutEffect(() => {
    links.keepPlace(path, route);
  }, [path, route]);

  // Nothing can be sent before the start has set up the API client.
  useEffect(() => {
    if (!started) return;
    const restart = links.takeRestart();
    if (restart === null) return;
    const failure = new Error();
    failure.name = restart.name;
    failure.stack = ''; // this place says nothing about the failure
    reportClientError(failure, { route: restart.route, component: null }, 'app.screen_restarted');
  }, [started]);
}
