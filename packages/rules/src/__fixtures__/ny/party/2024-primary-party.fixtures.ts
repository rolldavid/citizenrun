// The June 25, 2024 primary, from the Erie County Board of Elections' 2024 state and local political
// calendar: the designating-petition and opportunity-to-ballot dates every party position files by.
import type { RulesFixture } from '../../../types.ts';
import { ERIE_COUNTY_COMMITTEE } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'NY',
  source: {
    title: '2024 State and Local Political Calendar (Erie County Board of Elections)',
    url: 'https://elections.erie.gov/pdfs/2024%20Political%20Calendar.pdf',
    retrievedOn: '2026-12-07',
    sha256: 'df82bd812664d2e4e2c97e917b871c2fa2dab61def6fea079265fb20c2ed7f31',
  },
  contests: [
    {
      id: 'ny-2024-erie-county-committee-contests',
      office: ERIE_COUNTY_COMMITTEE,
      year: 2024,
      expect: [
        { date: '2024-06-25', kind: 'primary', party: 'democratic' },
        { date: '2024-06-25', kind: 'primary', party: 'republican' },
        { date: '2024-06-25', kind: 'primary', party: 'conservative' },
        { date: '2024-06-25', kind: 'primary', party: 'working_families' },
      ],
      quote: 'Primary Election- June 25',
    },
  ],
  cases: [
    {
      id: 'ny-2024-erie-county-committee-petitions',
      office: ERIE_COUNTY_COMMITTEE,
      contest: { date: '2024-06-25', kind: 'primary', party: 'republican' },
      expect: [
        {
          track: 'party_primary',
          petitionOpens: '2024-02-27',
          opensOn: '2024-04-01',
          closesOn: '2024-04-04',
          petitionDue: '2024-04-04',
          withdrawalDeadline: '2024-04-08',
        },
        {
          track: 'write_in',
          petitionOpens: '2024-03-19',
          closesOn: '2024-04-11',
          petitionDue: '2024-04-11',
        },
      ],
      quote:
        'Feb 27 First day for signing designating petitions. §6-134(4) Apr 1-4 Dates for filing designating petitions. §6-158(1) Apr 8 Last day to authorize designations. §6-120(3) Apr 8 Last day to accept or decline a designation. §6-158(2) Apr 12 Last day to fill a vacancy after a declination. §6-158(3) Apr 16 Last day to file authorization of substitution. §6-120(3) Mar 19 First day for signing OTB petitions. §6-164 Apr 11 Last day to file OTB petitions. §6-158(4)',
    },
  ],
};
