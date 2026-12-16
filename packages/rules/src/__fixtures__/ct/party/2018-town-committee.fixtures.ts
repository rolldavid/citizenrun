// The town committee primary of March 6, 2018, as the Secretary of the State's 2018 calendar
// publishes it: primary petitions filed with the registrars by 4:00 p.m. on January 31.
import type { RulesFixture } from '../../../types.ts';
import { townCommitteeFixture } from './build.ts';
import { CALENDAR_2018 } from './calendars.ts';

export const fixture: RulesFixture = townCommitteeFixture({
  year: 2018,
  source: CALENDAR_2018,
  primary: '2018-03-06',
  petitionDue: '2018-01-31',
  datesQuote:
    'Town Committee Members (9-391) Party endorsements: January 9-16, 2018 Certification of endorsements: January 17, 2018 (4:00 p.m.) Primary petitions filed by: January 31, 2018 (4:00 p.m.) Primary (6:00 a.m. - 8:00 p.m.): March 6, 2018',
  filingQuote:
    'JANUARY 31, 2018 (Wednesday) 4:00 p.m. REGISTRARS PRIMARY PETITIONS – FILING - TOWN COMMITTEE PRIMARIES. Primary petitions for opposition candidates for town committee must be submitted to respective registrars by 4:00 p.m. of this day.',
});
