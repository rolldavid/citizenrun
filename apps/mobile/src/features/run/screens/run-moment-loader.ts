import type * as Host from './run-moment-host';

/**
 * Loads the host of the question and of the celebration. An `import()` holds the name of every file
 * its code is spread over; from here that list is fetched on the first press, not with every page.
 */
export function loadRunMomentHost(): Promise<typeof Host> {
  return import('./run-moment-host');
}
