// The judicial offices' 2022 elections and qualifying period, as the Division of Elections'
// 2022-2023 calendar publishes them. 2022 was a year of apportionment, which moves only the federal
// qualifying period (s. 99.061(9), F.S.): the judicial period stayed in April.
import { CALENDAR_2022, judicialFixture } from './calendars.ts';

export const fixture = judicialFixture(CALENDAR_2022, {
  year: 2022,
  primary: '2022-08-23',
  general: '2022-11-08',
  petitionDue: '2022-03-28',
  opensOn: '2022-04-25',
  closesOn: '2022-04-29',
  electionDays: 'Primary Election Day August 23, 2022 … General Election Day November 8, 2022',
  qualifying:
    'Judicial, State Attorney (6th and 20th Judicial Circuit Only), Public Defender (20th Judicial Circuit Only), Justice of the Supreme Court, District Court of Appeal, Circuit Court Judges Noon, April 25 - Noon, April 29 … March 28 (Mon) Deadline to qualify by petition method for candidates for judicial, state attorney and public defender offices',
});
