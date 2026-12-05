// The 2026 city and school calendars give both election days, June 2 and November 3, and leave the
// choice to each school board by its first regular meeting in January: no contest is computed.
import type { RulesFixture } from '../../../types.ts';
import { SCHOOL_BOARD } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'SD',
  source: {
    title: '2026 City & School Election Calendars (last updated July 17, 2026)',
    url: 'https://sdsos.gov/elections-voting/upcoming-elections/municipal-school-information/City-School-Assets/Updated2026CitySchoolCalendars_v2.pdf',
    retrievedOn: '2026-12-04',
    sha256: 'a337f1138b87c447a86887f6a895b63dd99faa2ff4f95059a12069cf0aa4f9c5',
  },
  contests: [
    {
      id: 'sd-2026-school-board-date-chosen-by-board',
      office: SCHOOL_BOARD,
      year: 2026,
      expect: [],
      quote:
        'Deadline for the governing body to establish an election date (SDCL 9-13-1; 13-7-10). Cities: January 14th Schools: First Regular Meeting in January',
    },
  ],
  cases: [],
};
