// The town committee primary of March 3, 2020, as the Secretary of the State's 2020 calendar
// publishes it: primary petitions filed with the registrars by 4:00 p.m. on January 29.
import type { RulesFixture } from '../../../types.ts';
import { townCommitteeFixture } from './build.ts';
import { CALENDAR_2020 } from './calendars.ts';

export const fixture: RulesFixture = townCommitteeFixture({
  year: 2020,
  source: CALENDAR_2020,
  primary: '2020-03-03',
  petitionDue: '2020-01-29',
  datesQuote:
    'Town Committee Members Party endorsements: January 7-14, 2020 Certification of endorsements: January 15, 2020 (4:00 p.m.) Primary petitions filed by: January 29, 2020 (4:00 p.m.) Primary (6:00 a.m. - 8:00 p.m.): March 3, 2020',
  filingQuote:
    'JANUARY 29, 2020 (Wednesday) 4:00 p.m. REGISTRARS PRIMARY PETITIONS – TOWN COMMITTEE PRIMARY -- FILING. Primary petitions for opposition candidates for town committee must be submitted to respective registrars by 4:00 p. m. of this day.',
});
