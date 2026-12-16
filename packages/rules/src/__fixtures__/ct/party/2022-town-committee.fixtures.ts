// The town committee primary of March 1, 2022, as the Secretary of the State's 2022 calendar
// publishes it: primary petitions filed with the registrars by 4:00 p.m. on January 26.
import type { RulesFixture } from '../../../types.ts';
import { townCommitteeFixture } from './build.ts';
import { CALENDAR_2022 } from './calendars.ts';

export const fixture: RulesFixture = townCommitteeFixture({
  year: 2022,
  source: CALENDAR_2022,
  primary: '2022-03-01',
  petitionDue: '2022-01-26',
  datesQuote:
    'Town Committee Members (9-391) Party endorsements: January 4-11, 2022 Certification of endorsements: January 12, 2022 (4:00 p.m.) Primary petitions filed by: January 26, 2022 (4:00 p.m.) Primary (6:00 a.m. - 8:00 p.m.): March 1, 2022',
  filingQuote:
    'JANUARY 26, 2022 (Wednesday) 4:00 p.m. REGISTRARS PRIMARY PETITIONS – FILING - TOWN COMMITTEE PRIMARIES. Primary petitions for opposition candidates for town committee must be submitted to respective registrars by 4:00 p.m. of this day.',
});
