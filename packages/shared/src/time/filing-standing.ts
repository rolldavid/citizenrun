import type { FilingStatus } from '../schemas/civic.ts';
import { filingWindowState } from './filing-window.ts';
import type { FilingWindowInput } from './filing-window.ts';

/**
 * What a reader is told of a filing window, on every row, card, page and picture:
 * - `none`: no election to file for;
 * - `unknown`: no closing date is on file, or its sources differ on it;
 * - `opens`: filing has not opened, and the day it does is known;
 * - `closes`: only the closing day is known. Filing is not known to be open, so nothing says so;
 * - `open`: filing is open, or the law sets no day it opens;
 * - `closed`: the closing day, or its closing hour, has passed.
 * Days to file are counted in `open` and in no other.
 */
export type FilingStanding =
  | { state: 'none' }
  | { state: 'unknown' }
  | { state: 'opens'; opensInDays: number; closesInDays: number }
  | { state: 'closes'; closesInDays: number }
  | { state: 'open'; daysLeft: number }
  | { state: 'closed' };

/** A window with the status the server gave it; null for a window that is sent without one. */
export type FilingStandingInput = FilingWindowInput & { status: FilingStatus | null };

/**
 * Where a filing window stands at `now`. The server's status says whether filing is open; an opening
 * or a closing that has passed since the answer moves it on. A closing date alone never opens it.
 */
export function filingStanding(input: FilingStandingInput, now: Date): FilingStanding {
  const { status, opensOn, closesOn, openingBasis } = input;
  if (status === 'no_election') return { state: 'none' };
  // Closed is known without a day: of an office with nothing left to file for, or of disputed days.
  if (status === 'closed') return { state: 'closed' };
  if (closesOn === null) return { state: 'unknown' };
  const window = filingWindowState(input, now);
  switch (window.state) {
    case 'unknown':
    case 'closed':
      return { state: window.state };
    case 'not_open':
      // The server reads the same opening day by its own clock: a device that is behind it never
      // takes back what has opened.
      if (status === 'open') return { state: 'open', daysLeft: window.closesInDays };
      return {
        state: 'opens',
        opensInDays: window.opensInDays,
        closesInDays: window.closesInDays,
      };
    case 'open':
      return status === 'open' || opensOn !== null || openingBasis === 'not_set_by_law'
        ? { state: 'open', daysLeft: window.daysLeft }
        : { state: 'closes', closesInDays: window.daysLeft };
  }
}

/** What an office says of its next filing. `filingOpens` is not sent by an older server. */
export type OfficeFiling = {
  filingStatus: FilingStatus;
  filingOpens?: string | null | undefined;
  filingDeadline: { date: string; time: string | null; timezone: string | null } | null;
  jurisdiction: { timezone: string | null };
};

/** The window of an office's next filing, in the zone its dates are in. */
export function officeFilingWindow(office: OfficeFiling): FilingStandingInput {
  const deadline = office.filingDeadline;
  return {
    status: office.filingStatus,
    opensOn: office.filingOpens ?? null,
    closesOn: deadline?.date ?? null,
    closesTime: deadline?.time ?? null,
    zone: deadline?.timezone ?? office.jurisdiction.timezone,
  };
}

/** Where an office's next filing stands at `now`. */
export function officeFilingStanding(office: OfficeFiling, now: Date): FilingStanding {
  return filingStanding(officeFilingWindow(office), now);
}
