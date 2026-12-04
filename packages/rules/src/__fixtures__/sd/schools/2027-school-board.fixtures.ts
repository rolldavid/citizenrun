// The 2027 city and school calendars give both election days, June 8 and November 2, and leave the
// choice to each school board by its first regular meeting after January 1: no contest is computed.
import type { RulesFixture } from '../../../types.ts';
import { SCHOOL_BOARD } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'SD',
  source: {
    title: '2027 City & School Election Calendars (updated November 18, 2026)',
    url: 'https://sdsos.gov/elections-voting/upcoming-elections/municipal-school-information/City-School-Assets/2027_CitySchool_Election_Calendars_Final.pdf',
    retrievedOn: '2026-12-04',
    sha256: '2e69e54a9ed9fcde61ce80e76ff0382c719d4d62b63373c577155639550f07e2',
  },
  contests: [
    {
      id: 'sd-2027-school-board-date-chosen-by-board',
      office: SCHOOL_BOARD,
      year: 2027,
      expect: [],
      quote:
        'Deadline for the governing body to establish an election date (SDCL 9-13-1; 13-7-10). Cities: By January 14 Schools: By first regular meeting after January 1',
    },
  ],
  cases: [],
};
