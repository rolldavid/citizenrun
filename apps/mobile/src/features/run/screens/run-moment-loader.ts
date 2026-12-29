import type * as DatesHost from './left-dates-host';
import type * as Host from './run-moment-host';

// An `import()` holds the name of every file its code is spread over; from here those lists are fetched
// when they are needed, not with every page.

/** Loads the host of the question and of the celebration, on the first press. */
export function loadRunMomentHost(): Promise<typeof Host> {
  return import('./run-moment-host');
}

/** Loads the host of the dates that ended runs leave in the phone's calendar. */
export function loadLeftDatesHost(): Promise<typeof DatesHost> {
  return import('./left-dates-host');
}
