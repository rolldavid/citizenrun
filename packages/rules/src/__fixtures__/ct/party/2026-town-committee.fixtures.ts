// The town committee primary of March 3, 2026, as the Secretary of the State's 2026 calendar
// publishes it: primary petitions filed with the registrars by 4:00 p.m. on January 28.
import type { RulesFixture } from '../../../types.ts';
import { townCommitteeFixture } from './build.ts';
import { CALENDAR_2026 } from './calendars.ts';

export const fixture: RulesFixture = townCommitteeFixture({
  year: 2026,
  source: CALENDAR_2026,
  primary: '2026-03-03',
  petitionDue: '2026-01-28',
  datesQuote:
    'March 3, 2026, 6:00 a.m. to 8:00 p.m. (Tuesday) All Election Officials Primary Day – Town Committee Primaries. Primary for town committee, if valid petition(s) have been filed. Hours: 6:00 a.m. to 8:00 p.m.',
  filingQuote:
    'January 28, 2026, at 4:00 p.m. (Wednesday) Registrars Primary Petitions – Filing - Town Committee Primaries. Primary petitions for opposition candidates for town committee must be submitted to respective registrars by 4:00 p.m. on this day.',
});
