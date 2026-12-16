// The town committee primary of March 5, 2024, as the Secretary of the State's 2024 calendar
// publishes it: primary petitions filed with the registrars by 4:00 p.m. on January 31.
import type { RulesFixture } from '../../../types.ts';
import { townCommitteeFixture } from './build.ts';
import { CALENDAR_2024 } from './calendars.ts';

export const fixture: RulesFixture = townCommitteeFixture({
  year: 2024,
  source: CALENDAR_2024,
  primary: '2024-03-05',
  petitionDue: '2024-01-31',
  datesQuote:
    'Town Committee Members Party endorsements: January 9-16, 2024 Certification of endorsements: January 17, 2024 (4:00 p.m.) Primary petitions filed by: January 31, 2024 (4:00 p.m.) Primary (6:00 a.m. – 8:00 p.m.): March 5, 2024',
  filingQuote:
    'JANUARY 31, 2024 (Wednesday) 4:00 p.m. REGISTRARS PRIMARY PETITIONS – TOWN COMMITTEE PRIMARY – FILING. Primary petitions for opposition candidates for town committee must be submitted to respective registrars by 4:00 p.m. of this day.',
});
