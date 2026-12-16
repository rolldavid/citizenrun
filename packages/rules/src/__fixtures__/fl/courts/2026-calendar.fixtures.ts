// The judicial offices' 2026 elections and qualifying period, as the Division of Elections' 2026
// calendar publishes them. 2026 is a year of apportionment for U.S. Representatives only; the
// judicial period is the first qualifying period.
import { CALENDAR_2026, judicialFixture } from './calendars.ts';

export const fixture = judicialFixture(CALENDAR_2026, {
  year: 2026,
  primary: '2026-08-18',
  general: '2026-11-03',
  petitionDue: '2026-03-23',
  opensOn: '2026-04-20',
  closesOn: '2026-04-24',
  electionDays: 'Primary Election Day August 18, 2026 … General Election Day November 3, 2026',
  qualifying:
    'March 23, 2026 (Mon) Deadline for candidates for U.S. Senator, State Attorney (20th Judicial Circuit Only), and Public Defender (20th Judicial Circuit only), and Judicial Offices (i.e., Justice(s) of the Supreme Court, District Court of Appeal Judges, Circuit Court Judges, and County Court Judges*) seeking to qualify by petition to submit their signed petitions to Supervisors of Elections … April 20, 2026 (Mon) Qualifying period begins … Judicial Offices … §§99.061 and 105.031, F.S. – Noon of the 120th day prior to the date of the Primary Election … April 24, 2026 (Fri) Qualifying period ends … Judicial Offices … No later than noon of the 116th day prior to the date of the Primary Election',
});
