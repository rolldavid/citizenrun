// The judicial offices' 2024 elections and qualifying period, as the Division of Elections'
// 2024-2025 calendar publishes them.
import { CALENDAR_2024, judicialFixture } from './calendars.ts';

export const fixture = judicialFixture(CALENDAR_2024, {
  year: 2024,
  primary: '2024-08-20',
  general: '2024-11-05',
  petitionDue: '2024-03-25',
  opensOn: '2024-04-22',
  closesOn: '2024-04-26',
  electionDays: 'PRIMARY ELECTION DAY August 20, 2024 … GENERAL ELECTION DAY November 5, 2024',
  qualifying:
    'Judicial Offices (i.e., Justice(s) of the Supreme Court, District Court of Appeal Judges, Circuit Court Judges, and County Court Judges*) … Noon, April 22, 2024 - Noon, April 26, 2024 … March 25 (Mon) Deadline for federal, judicial, state attorney and public defender candidates seeking to qualify by the petition method to submit their signed petitions to Supervisors of Elections',
});
